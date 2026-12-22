/**
 * Abonnement d'un compte chez Stripe, côté membre : page de paiement (carte ou prélèvement SEPA), changement de formule,
 * résiliation, facture à régler, espace de facturation. Seul le propriétaire du compte y accède.
 *
 * Chaque action verrouille la fiche du compte, agit chez Stripe, puis relit l'état (`subscription-sync.ts`). Aucune donnée
 * de carte ni d'IBAN ne passe par ALTAIR.
 */
import { count, eq } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { writeAudit } from "@/lib/services/core/audit";
import { assertNotAssistance } from "@/lib/services/core/assistance-guard";
import { PACK_CODES } from "@/lib/modules/packs";
import { GROUP_MIN_ESTABLISHMENTS, billedEstablishments, groupEligible, quote } from "@/lib/billing/pricing";
import { disputedSince, isLive, nextAnniversary } from "@/lib/billing/state";
import { paymentReady, stripeRequest } from "@/lib/billing/stripe-client";
import { billingAccount, type BillingAccount } from "./offer";
import {
  INVOICE_FOOTER,
  ensureCustomer,
  ensureGroupCoupon,
  ensurePrice,
  ensureTaxRate,
  openSubscriptions,
  stopSubscription,
  unpaidInvoices,
  type List,
  type Session,
  type Subscription,
} from "./stripe-objects";
import {
  BillingError,
  applyTarget,
  isSessionId,
  reload,
  settleSession,
  syncLocked,
  withAccount,
  type Tx,
} from "./subscription-sync";

export { BillingError };

const choiceSchema = z.object({
  packs: z.array(z.enum(PACK_CODES)).min(1, "Choisissez au moins un module.").max(PACK_CODES.length),
  commitment: z.boolean(),
});
export type SubscriptionChoice = z.input<typeof choiceSchema>;

/** Seul le propriétaire engage une dépense, et jamais l'équipe ALTAIR à sa place pendant une assistance. */
function guard(ctx: AccessContext) {
  assertPermission(ctx, "structure.manage");
  if (ctx.role !== "owner" || ctx.establishmentIds !== null) throw new PermissionDeniedError("structure.manage");
  assertNotAssistance((m) => new BillingError(m));
  if (!paymentReady())
    throw new BillingError("Le paiement en ligne n'est pas encore ouvert. Rien ne vous est demandé.");
}

export async function establishmentCount(organizationId: string, dbx: DB | Tx = defaultDb): Promise<number> {
  const [r] = await dbx
    .select({ n: count() })
    .from(schema.establishments)
    .where(eq(schema.establishments.organizationId, organizationId));
  return r?.n ?? 0;
}

/** Vérifie le droit, puis exécute `fn` avec la fiche du compte verrouillée. */
async function locked<T>(ctx: AccessContext, dbx: DB, fn: (tx: Tx, account: BillingAccount) => Promise<T>): Promise<T> {
  guard(ctx);
  const r = await withAccount(ctx.organizationId, dbx, async (tx, account) => ({ value: await fn(tx, account) }));
  if (!r) throw new BillingError("Votre compte n'est pas concerné par l'abonnement pour le moment.");
  return r.value;
}

type LiveAccount = BillingAccount & { stripeSubscriptionId: string };
const lockedLive = <T>(ctx: AccessContext, dbx: DB, fn: (tx: Tx, account: LiveAccount) => Promise<T>): Promise<T> =>
  locked(ctx, dbx, (tx, account) => {
    const { stripeSubscriptionId } = account;
    if (!stripeSubscriptionId || !isLive(account.status)) throw new BillingError("Aucun abonnement en cours.");
    return fn(tx, { ...account, stripeSubscriptionId });
  });

async function checkedChoice(ctx: AccessContext, input: SubscriptionChoice, engaged: boolean, tx: Tx) {
  const parsed = choiceSchema.safeParse(input);
  if (!parsed.success) throw new BillingError(parsed.error.issues[0]?.message ?? "Choix invalide.");
  const real = await establishmentCount(ctx.organizationId, tx);
  if (!real) throw new BillingError("Créez d'abord votre établissement.");
  const { commitment } = parsed.data;
  if (commitment && !engaged && !groupEligible(real))
    throw new BillingError(`Le tarif groupe demande au moins ${GROUP_MIN_ESTABLISHMENTS} établissements.`);
  return {
    packs: PACK_CODES.filter((c) => parsed.data.packs.includes(c)),
    commitment,
    establishments: billedEstablishments(real, commitment),
  };
}

const audit = (tx: Tx, ctx: AccessContext, action: string, change: { before?: object; after?: object }) =>
  writeAudit(tx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action,
    entityType: "billing_account",
    entityId: ctx.organizationId,
    ...change,
  });

/* ----------------------------------------------------- S'abonner ----------------------------------------------------- */

/** Stripe refuse une fin de période gratuite à moins de 48 h : une marge d'une heure en plus, offerte au membre. */
const MIN_TRIAL_MS = 49 * 3_600_000;

const DEBT = "Une facture reste à régler : réglez-la d'abord avec le bouton « Régler la facture ».";
const DISPUTE = "Un paiement a été contesté auprès de votre banque : écrivez à l'assistance pour le régler.";

/** Ouvre la page de paiement de Stripe. Pendant la période gratuite, le premier paiement attend sa fin. */
export async function startCheckout(
  ctx: AccessContext,
  input: SubscriptionChoice,
  appUrl: string,
  dbx: DB = defaultDb,
  now = new Date(),
): Promise<{ url: string }> {
  // « deja » : un paiement fait dans un autre onglet vient d'être repris ; il doit être enregistré avant le message.
  const r = await locked(ctx, dbx, async (tx, first) => {
    if (disputedSince(first.disputes)) throw new BillingError(DISPUTE);
    if (isLive(first.status)) throw new BillingError("Vous avez déjà un abonnement : modifiez-le ci-dessous.");
    const c = await checkedChoice(ctx, input, false, tx);
    // Une seule page de paiement à la fois ; et rien de payé ailleurs qui n'aurait pas encore été enregistré.
    await settleSession(tx, first, true, now);
    const customer = await ensureCustomer(tx, await reload(tx, ctx.organizationId), ctx.userId);
    for (const s of await openSubscriptions(customer))
      if (isLive(s.status)) await syncLocked(tx, await reload(tx, ctx.organizationId), s.id, now);
    const account = await reload(tx, ctx.organizationId);
    if (isLive(account.status)) return { kind: "deja" as const };
    // Une dette se règle avant de reprendre : arrêter de payer puis se réabonner n'efface rien.
    if ((await unpaidInvoices(customer)).length) throw new BillingError(DEBT);

    const q = quote(c.packs, c.establishments, c.commitment);
    const [price, tax, coupon] = await Promise.all([
      ensurePrice(q.formula),
      ensureTaxRate(),
      c.commitment ? ensureGroupCoupon() : null,
    ]);
    const trialEnd =
      account.freeUntil > now
        ? Math.floor(Math.max(account.freeUntil.getTime(), now.getTime() + MIN_TRIAL_MS) / 1000)
        : null;
    const back = `${appUrl}/administration/abonnement`;
    const s = await stripeRequest<Session>("POST", "/checkout/sessions", {
      mode: "subscription",
      locale: "fr",
      customer,
      customer_update: { name: "auto", address: "auto" },
      client_reference_id: ctx.organizationId,
      allowed_payment_method_types: ["card", "sepa_debit"],
      // Moyen de paiement toujours demandé, même quand le premier paiement attend la fin de la période gratuite.
      payment_method_collection: "always",
      billing_address_collection: "required",
      tax_id_collection: { enabled: true },
      line_items: [{ price, quantity: q.quantity }],
      ...(coupon ? { discounts: [{ coupon }] } : {}),
      subscription_data: {
        default_tax_rates: [tax],
        trial_end: trialEnd,
        metadata: {
          organization_id: ctx.organizationId,
          packs: c.packs.join(","),
          etablissements: c.establishments,
          engagement: c.commitment ? "1an" : "non",
        },
        invoice_settings: { footer: INVOICE_FOOTER },
      },
      success_url: `${back}?paiement=ok&session={CHECKOUT_SESSION_ID}`,
      cancel_url: `${back}?paiement=abandon`,
    });
    if (!s.url) throw new BillingError("La page de paiement ne s'est pas ouverte. Réessayez.");
    await tx
      .update(schema.billingAccounts)
      .set({ checkoutSessionId: s.id, updatedAt: now })
      .where(eq(schema.billingAccounts.organizationId, ctx.organizationId));
    await audit(tx, ctx, "billing.checkout", {
      after: { packs: c.packs, establishments: c.establishments, commitment: c.commitment, ht: q.ht.toFixed() },
    });
    return { kind: "ouvert" as const, url: s.url };
  });
  if (r.kind === "deja")
    throw new BillingError("Votre paiement est déjà enregistré : rechargez cette page pour voir votre abonnement.");
  return { url: r.url };
}

/** Retour de la page de paiement : l'état est relu tout de suite, sans attendre l'événement de Stripe. */
export async function finishCheckout(ctx: AccessContext, sessionId: string, dbx: DB = defaultDb): Promise<boolean> {
  if (!isSessionId(sessionId)) return false;
  return locked(ctx, dbx, async (tx, account) => {
    if (account.checkoutSessionId === sessionId) {
      const s = await stripeRequest<Session>("GET", `/checkout/sessions/${sessionId}`);
      if (s.client_reference_id === ctx.organizationId && s.subscription) await syncLocked(tx, account, s.subscription);
    }
    return isLive((await reload(tx, ctx.organizationId)).status);
  });
}

/* ------------------------------------------------ Modifier et résilier ------------------------------------------------ */

/** Change les modules, ou prend l'engagement de groupe. L'engagement en cours ne s'enlève pas avant son anniversaire. */
export async function changeSubscription(ctx: AccessContext, input: SubscriptionChoice, dbx: DB = defaultDb) {
  await lockedLive(ctx, dbx, async (tx, account) => {
    if (account.pastDueSince || account.status === "past_due") throw new BillingError(DEBT);
    if (disputedSince(account.disputes)) throw new BillingError(DISPUTE);
    if (account.cancelAt)
      throw new BillingError("Une résiliation est prévue : annulez-la d'abord pour changer de formule.");
    const engaged = !!account.commitmentStartedAt;
    const c = await checkedChoice(ctx, input, engaged, tx);
    if (engaged && !c.commitment)
      throw new BillingError(
        "Votre engagement d'un an est en cours. Vous pouvez résilier pour sa date anniversaire, puis reprendre sans engagement.",
      );
    await applyTarget(account.stripeSubscriptionId, c, { strict: true, commit: c.commitment && !engaged });
    await audit(tx, ctx, "billing.change", {
      before: { packs: account.packs, establishments: account.establishments, commitment: engaged },
      after: { packs: c.packs, establishments: c.establishments, commitment: c.commitment },
    });
    await syncLocked(tx, account, account.stripeSubscriptionId);
  });
}

/** Engagement déjà commencé (premier mois payé au tarif groupe) : la fin est sa date anniversaire. */
const anniversaryOf = (a: BillingAccount, now: Date): Date | null =>
  a.commitmentStartedAt && a.commitmentStartedAt <= now ? nextAnniversary(a.commitmentStartedAt, now) : null;

/**
 * Date de fin si la résiliation est demandée maintenant : fin de la période gratuite ou du mois payé sans engagement,
 * date anniversaire avec l'engagement d'un an (qui ne commence qu'au premier paiement).
 */
export const cancellationDate = (a: BillingAccount, now = new Date()): Date | null =>
  anniversaryOf(a, now) ?? a.currentPeriodEnd;

export async function cancelSubscription(
  ctx: AccessContext,
  dbx: DB = defaultDb,
  now = new Date(),
): Promise<Date | null> {
  return lockedLive(ctx, dbx, async (tx, account) => {
    if (account.cancelAt) return account.cancelAt;
    const anniversary = anniversaryOf(account, now);
    await stripeRequest(
      "POST",
      `/subscriptions/${account.stripeSubscriptionId}`,
      anniversary
        ? { cancel_at: Math.floor(anniversary.getTime() / 1000), proration_behavior: "none" }
        : { cancel_at_period_end: true },
    );
    await audit(tx, ctx, "billing.cancel", {
      after: { cancelAt: cancellationDate(account, now)?.toISOString() ?? null },
    });
    await syncLocked(tx, account, account.stripeSubscriptionId);
    return (await reload(tx, ctx.organizationId)).cancelAt;
  });
}

/** Annule la résiliation prévue : l'abonnement continue comme avant. */
export async function resumeSubscription(ctx: AccessContext, dbx: DB = defaultDb) {
  await lockedLive(ctx, dbx, async (tx, account) => {
    if (!account.cancelAt) return;
    const path = `/subscriptions/${account.stripeSubscriptionId}`;
    const sub = await stripeRequest<Subscription>("GET", path);
    await stripeRequest("POST", path, sub.cancel_at_period_end ? { cancel_at_period_end: false } : { cancel_at: "" });
    await audit(tx, ctx, "billing.resume", { before: { cancelAt: account.cancelAt.toISOString() } });
    await syncLocked(tx, account, account.stripeSubscriptionId);
  });
}

/** Facture refusée : page de paiement de cette facture, la plus ancienne d'abord. Changer de carte ne suffit pas à la régler. */
export async function openUnpaidInvoice(ctx: AccessContext, dbx: DB = defaultDb): Promise<{ url: string } | null> {
  return locked(ctx, dbx, async (tx, account) => {
    if (!account.stripeCustomerId) throw new BillingError("Aucune facture pour le moment.");
    const url = (await unpaidInvoices(account.stripeCustomerId)).find((i) => i.hosted_invoice_url)?.hosted_invoice_url;
    if (url) return { url };
    // Réglée entre-temps : l'état est relu et l'accès rouvert.
    if (account.stripeSubscriptionId) await syncLocked(tx, account, account.stripeSubscriptionId);
    return null;
  });
}

/** Espace de facturation de Stripe : factures PDF, carte ou IBAN. La résiliation reste dans ALTAIR (règle de l'engagement). */
export async function openBillingPortal(
  ctx: AccessContext,
  appUrl: string,
  dbx: DB = defaultDb,
): Promise<{ url: string }> {
  guard(ctx);
  const account = await billingAccount(ctx.organizationId, dbx);
  if (!account?.stripeCustomerId) throw new BillingError("Aucune facture pour le moment.");
  const list = await stripeRequest<List<{ id: string; metadata: Record<string, string> | null }>>(
    "GET",
    "/billing_portal/configurations",
    { active: true, limit: 100 },
  );
  const configuration =
    list.data.find((x) => x.metadata?.altair === "v1")?.id ??
    (
      await stripeRequest<{ id: string }>("POST", "/billing_portal/configurations", {
        metadata: { altair: "v1" },
        features: {
          invoice_history: { enabled: true },
          payment_method_update: { enabled: true },
          customer_update: { enabled: true, allowed_updates: ["email", "address", "tax_id"] },
          subscription_cancel: { enabled: false },
        },
      })
    ).id;
  return stripeRequest<{ url: string }>("POST", "/billing_portal/sessions", {
    customer: account.stripeCustomerId,
    configuration,
    locale: "fr",
    return_url: `${appUrl}/administration/abonnement`,
  });
}

/* ------------------------------------------------ Passe automatique ------------------------------------------------ */

/**
 * Établissement ajouté : facturé tout de suite, au jour près, jusqu'à la fin du mois. Établissement retiré : il ne compte
 * plus à partir du prochain mois. Rien ne change tant qu'une facture est en retard.
 */
export async function syncEstablishments(tx: Tx, account: BillingAccount, now: Date): Promise<number | null> {
  const { stripeSubscriptionId: id, organizationId } = account;
  if (!id || !isLive(account.status) || account.pastDueSince || account.collectionPaused || !account.packs?.length)
    return null;
  const real = await establishmentCount(organizationId, tx);
  const establishments = billedEstablishments(real, !!account.commitmentStartedAt);
  if (!real || establishments === account.establishments) return null;
  await applyTarget(
    id,
    { packs: PACK_CODES.filter((c) => account.packs!.includes(c)), establishments },
    { strict: false },
  );
  await writeAudit(tx, {
    organizationId,
    userId: null,
    action: "billing.establishments",
    entityType: "billing_account",
    entityId: organizationId,
    before: { establishments: account.establishments },
    after: { establishments },
  });
  await syncLocked(tx, account, id, now);
  return establishments;
}

/** Compte suspendu par ALTAIR : plus aucun mois facturé pendant la suspension ; reprise au retour. */
export async function pauseCollection(tx: Tx, account: BillingAccount, paused: boolean, now: Date): Promise<void> {
  const { stripeSubscriptionId: id } = account;
  if (!id || !isLive(account.status) || account.collectionPaused === paused) return;
  await stripeRequest("POST", `/subscriptions/${id}`, { pause_collection: paused ? { behavior: "void" } : "" });
  await syncLocked(tx, account, id, now);
}

/** Fermeture définitive du compte : plus aucun prélèvement ne doit partir après l'effacement des données. */
export async function endSubscriptionForErasure(organizationId: string, dbx: DB = defaultDb): Promise<void> {
  await withAccount(organizationId, dbx, async (tx, account) => {
    // Sans clé de paiement ni abonnement en cours, il n'y a rien à arrêter : l'effacement ne doit pas rester bloqué.
    if (!account.stripeCustomerId || (!paymentReady() && !isLive(account.status))) return;
    // Page de paiement encore ouverte dans un onglet : fermée, elle ne peut plus créer d'abonnement.
    await settleSession(tx, account, true);
    for (const s of await openSubscriptions(account.stripeCustomerId)) await stopSubscription(s.id);
    if (account.stripeSubscriptionId) await syncLocked(tx, account, account.stripeSubscriptionId);
  });
}
