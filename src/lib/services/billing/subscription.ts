/**
 * Abonnement d'un compte chez Stripe : page de paiement (carte ou prélèvement SEPA), changement de formule, résiliation,
 * factures (créées et numérotées par Stripe à chaque échéance, consultables dans l'espace de facturation).
 *
 * Stripe fait foi : chaque événement reçu relit l'abonnement chez Stripe puis recopie son état dans `billing_accounts`.
 * L'ordre d'arrivée et les doublons n'ont donc aucun effet. Aucune donnée de carte ni d'IBAN ne passe par ALTAIR.
 */
import { and, count, eq } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { assertPermission, PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { DomainError } from "@/lib/errors";
import { writeAudit } from "@/lib/services/core/audit";
import { assertNotAssistance } from "@/lib/services/core/assistance-guard";
import { PACK_CODES, type PackCode } from "@/lib/modules/packs";
import {
  ALL_MODULES_PRICE_CENTS,
  GROUP_DISCOUNT_PERCENT,
  GROUP_MIN_ESTABLISHMENTS,
  MODULE_PRICE_CENTS,
  VAT_PERCENT,
  formulaFor,
  groupEligible,
  packsIncluded,
  quote,
  type Formula,
} from "@/lib/billing/pricing";
import { isLive, nextAnniversary } from "@/lib/billing/state";
import { StripeError, paymentReady, stripeRequest } from "@/lib/billing/stripe-client";
import { billingAccount, type BillingAccount } from "./offer";

const B = schema.billingAccounts;

export class BillingError extends DomainError {}

type List<T> = { data: T[] };
type Subscription = {
  id: string;
  status: string;
  customer: string;
  cancel_at: number | null;
  cancel_at_period_end: boolean;
  trial_end: number | null;
  start_date: number;
  metadata: Record<string, string>;
  items: List<{ id: string; quantity?: number; current_period_end: number; price: { id: string } }>;
};
type Session = { id: string; url: string | null; client_reference_id: string | null; subscription: string | null };

const date = (s: number | null | undefined) => (s ? new Date(s * 1000) : null);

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

export async function establishmentCount(organizationId: string, dbx: DB = defaultDb): Promise<number> {
  const [r] = await dbx
    .select({ n: count() })
    .from(schema.establishments)
    .where(eq(schema.establishments.organizationId, organizationId));
  return r?.n ?? 0;
}

async function load(ctx: AccessContext, dbx: DB): Promise<BillingAccount> {
  const account = await billingAccount(ctx.organizationId, dbx);
  if (!account) throw new BillingError("Votre compte n'est pas concerné par l'abonnement pour le moment.");
  return account;
}

async function loadLive(ctx: AccessContext, dbx: DB) {
  const account = await load(ctx, dbx);
  if (!account.stripeSubscriptionId || !isLive(account.status)) throw new BillingError("Aucun abonnement en cours.");
  return { ...account, stripeSubscriptionId: account.stripeSubscriptionId };
}

async function checkedChoice(ctx: AccessContext, input: SubscriptionChoice, dbx: DB) {
  const parsed = choiceSchema.safeParse(input);
  if (!parsed.success) throw new BillingError(parsed.error.issues[0]?.message ?? "Choix invalide.");
  const establishments = await establishmentCount(ctx.organizationId, dbx);
  if (!establishments) throw new BillingError("Créez d'abord votre établissement.");
  return { packs: parsed.data.packs, commitment: parsed.data.commitment, establishments };
}

/* ------------------------------------------------ Tarifs chez Stripe ------------------------------------------------ */

const PRICES: Record<Formula, { key: string; name: string; cents: number }> = {
  modules: { key: "altair_module_mensuel", name: "ALTAIR, un module", cents: MODULE_PRICE_CENTS },
  complet: { key: "altair_complet_mensuel", name: "ALTAIR, tous les modules", cents: ALL_MODULES_PRICE_CENTS },
};

/** Tarif retrouvé par sa clé, créé au premier besoin ; un prix changé dans le code crée un nouveau tarif sans toucher l'ancien. */
async function ensurePrice(formula: Formula): Promise<string> {
  const p = PRICES[formula];
  const found = await stripeRequest<List<{ id: string; unit_amount: number }>>("GET", "/prices", {
    lookup_keys: [p.key],
    active: true,
  });
  const same = found.data.find((x) => x.unit_amount === p.cents);
  if (same) return same.id;
  const made = await stripeRequest<{ id: string }>(
    "POST",
    "/prices",
    {
      currency: "eur",
      unit_amount: p.cents,
      tax_behavior: "exclusive",
      recurring: { interval: "month" },
      lookup_key: p.key,
      transfer_lookup_key: true,
      product_data: { name: p.name },
    },
    { idempotencyKey: `${p.key}:${p.cents}` },
  );
  return made.id;
}

async function ensureTaxRate(): Promise<string> {
  const found = await stripeRequest<List<{ id: string; percentage: number; metadata: Record<string, string> }>>(
    "GET",
    "/tax_rates",
    { active: true, limit: 100 },
  );
  const same = found.data.find((x) => x.metadata.altair === "tva" && x.percentage === VAT_PERCENT);
  if (same) return same.id;
  const made = await stripeRequest<{ id: string }>(
    "POST",
    "/tax_rates",
    { display_name: "TVA", percentage: VAT_PERCENT, inclusive: false, country: "FR", metadata: { altair: "tva" } },
    { idempotencyKey: `altair-tva:${VAT_PERCENT}` },
  );
  return made.id;
}

async function ensureGroupCoupon(): Promise<string> {
  const id = `altair-groupe-${GROUP_DISCOUNT_PERCENT}`;
  try {
    await stripeRequest("GET", `/coupons/${id}`);
  } catch (e) {
    if (!(e instanceof StripeError) || e.status !== 404) throw e;
    await stripeRequest("POST", "/coupons", {
      id,
      name: `Tarif groupe, engagement 1 an (-${GROUP_DISCOUNT_PERCENT} %)`,
      percent_off: GROUP_DISCOUNT_PERCENT,
      duration: "forever",
    });
  }
  return id;
}

/* ----------------------------------------------------- S'abonner ----------------------------------------------------- */

/** Stripe refuse une fin de période gratuite à moins de 48 h : une marge d'une heure en plus, offerte au membre. */
const MIN_TRIAL_MS = 49 * 3_600_000;

/** Mentions obligatoires entre professionnels (code de commerce, art. L441-9 et D441-5), en bas de chaque facture. */
const INVOICE_FOOTER =
  "Pas d'escompte pour paiement anticipé. En cas de retard : pénalités au taux de trois fois l'intérêt légal et indemnité forfaitaire de 40 € pour frais de recouvrement.";

const meta = (organizationId: string, packs: readonly string[], commitment: boolean) => ({
  organization_id: organizationId,
  packs: packs.join(","),
  engagement: commitment ? "1an" : "non",
});

async function ensureCustomer(ctx: AccessContext, account: BillingAccount, dbx: DB): Promise<string> {
  if (account.stripeCustomerId) return account.stripeCustomerId;
  const [who] = await dbx
    .select({ name: schema.organizations.name, email: schema.users.email })
    .from(schema.organizations)
    .innerJoin(schema.users, eq(schema.users.id, ctx.userId))
    .where(eq(schema.organizations.id, ctx.organizationId));
  const c = await stripeRequest<{ id: string }>(
    "POST",
    "/customers",
    {
      name: who?.name,
      email: who?.email,
      preferred_locales: ["fr"],
      metadata: { organization_id: ctx.organizationId },
    },
    { idempotencyKey: `altair-membre:${ctx.organizationId}` },
  );
  await dbx
    .update(B)
    .set({ stripeCustomerId: c.id, updatedAt: new Date() })
    .where(eq(B.organizationId, ctx.organizationId));
  return c.id;
}

/** Ouvre la page de paiement de Stripe. Pendant la période gratuite, le premier paiement attend sa fin. */
export async function startCheckout(
  ctx: AccessContext,
  input: SubscriptionChoice,
  appUrl: string,
  dbx: DB = defaultDb,
  now = new Date(),
): Promise<{ url: string }> {
  guard(ctx);
  const account = await load(ctx, dbx);
  if (isLive(account.status)) throw new BillingError("Vous avez déjà un abonnement : modifiez-le ci-dessous.");
  if (account.status === "unpaid")
    throw new BillingError("Une facture reste à régler : ouvrez « Factures et moyen de paiement ».");
  const c = await checkedChoice(ctx, input, dbx);
  if (c.commitment && !groupEligible(c.establishments))
    throw new BillingError(`Le tarif groupe demande au moins ${GROUP_MIN_ESTABLISHMENTS} établissements.`);
  const q = quote(c.packs, c.establishments, c.commitment);
  // Une seule page de paiement ouverte à la fois : deux onglets ne créent pas deux abonnements.
  if (account.checkoutSessionId)
    await stripeRequest("POST", `/checkout/sessions/${account.checkoutSessionId}/expire`).catch((e) => {
      // Déjà terminée ou expirée : Stripe répond 400, c'est l'état voulu. Une panne, elle, arrête tout.
      if (!(e instanceof StripeError) || e.status !== 400) throw e;
    });
  const customer = await ensureCustomer(ctx, account, dbx);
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
    billing_address_collection: "required",
    tax_id_collection: { enabled: true },
    line_items: [{ price, quantity: q.quantity }],
    ...(coupon ? { discounts: [{ coupon }] } : {}),
    subscription_data: {
      default_tax_rates: [tax],
      trial_end: trialEnd,
      metadata: meta(ctx.organizationId, c.packs, c.commitment),
      invoice_settings: { footer: INVOICE_FOOTER },
    },
    success_url: `${back}?paiement=ok&session={CHECKOUT_SESSION_ID}`,
    cancel_url: `${back}?paiement=abandon`,
  });
  if (!s.url) throw new BillingError("La page de paiement ne s'est pas ouverte. Réessayez.");
  await dbx.transaction(async (tx) => {
    await tx.update(B).set({ checkoutSessionId: s.id, updatedAt: now }).where(eq(B.organizationId, ctx.organizationId));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "billing.checkout",
      entityType: "billing_account",
      entityId: ctx.organizationId,
      after: { packs: c.packs, establishments: c.establishments, commitment: c.commitment, ht: q.ht.toFixed() },
    });
  });
  return { url: s.url };
}

/** Retour de la page de paiement : l'état est relu tout de suite, sans attendre l'événement de Stripe. */
export async function finishCheckout(ctx: AccessContext, sessionId: string, dbx: DB = defaultDb): Promise<boolean> {
  guard(ctx);
  if (!/^cs_[A-Za-z0-9_]{5,200}$/.test(sessionId)) return false;
  const account = await load(ctx, dbx);
  if (account.checkoutSessionId !== sessionId) return isLive(account.status);
  const s = await stripeRequest<Session>("GET", `/checkout/sessions/${sessionId}`);
  if (s.client_reference_id !== ctx.organizationId || !s.subscription) return false;
  await syncSubscription(s.subscription, dbx);
  return isLive((await billingAccount(ctx.organizationId, dbx))?.status);
}

/* ------------------------------------------------ Modifier et résilier ------------------------------------------------ */

async function applyItems(
  subscriptionId: string,
  organizationId: string,
  c: { packs: readonly PackCode[]; establishments: number; commitment: boolean },
  addCoupon: boolean,
) {
  const q = quote(c.packs, c.establishments, c.commitment);
  const [sub, price, coupon] = await Promise.all([
    stripeRequest<Subscription>("GET", `/subscriptions/${subscriptionId}`),
    ensurePrice(q.formula),
    addCoupon ? ensureGroupCoupon() : null,
  ]);
  const item = sub.items.data[0];
  if (!item) throw new BillingError("Abonnement illisible : contactez l'assistance.");
  await stripeRequest("POST", `/subscriptions/${subscriptionId}`, {
    items: [{ id: item.id, price, quantity: q.quantity }],
    // Le mois en cours est ajusté au jour près sur la facture suivante, dans les deux sens.
    proration_behavior: "create_prorations",
    metadata: meta(organizationId, c.packs, c.commitment),
    ...(coupon ? { discounts: [{ coupon }] } : {}),
  });
}

/** Change les modules, ou prend l'engagement de groupe. L'engagement en cours ne s'enlève pas avant son anniversaire. */
export async function changeSubscription(ctx: AccessContext, input: SubscriptionChoice, dbx: DB = defaultDb) {
  guard(ctx);
  const account = await loadLive(ctx, dbx);
  if (account.cancelAt)
    throw new BillingError("Une résiliation est prévue : annulez-la d'abord pour changer de formule.");
  const c = await checkedChoice(ctx, input, dbx);
  const engaged = !!account.commitmentStartedAt;
  if (engaged && !c.commitment)
    throw new BillingError(
      "Votre engagement d'un an est en cours. Vous pouvez résilier pour sa date anniversaire, puis reprendre sans engagement.",
    );
  if (!engaged && c.commitment && !groupEligible(c.establishments))
    throw new BillingError(`Le tarif groupe demande au moins ${GROUP_MIN_ESTABLISHMENTS} établissements.`);
  await applyItems(account.stripeSubscriptionId, ctx.organizationId, c, c.commitment && !engaged);
  await writeAudit(dbx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "billing.change",
    entityType: "billing_account",
    entityId: ctx.organizationId,
    before: { packs: account.packs, commitment: engaged },
    after: { packs: c.packs, commitment: c.commitment, establishments: c.establishments },
  });
  await syncSubscription(account.stripeSubscriptionId, dbx);
}

/**
 * Date de fin si la résiliation est demandée maintenant : fin de la période gratuite ou du mois payé sans engagement,
 * date anniversaire avec l'engagement d'un an (qui ne commence qu'au premier paiement).
 */
export function cancellationDate(a: BillingAccount, now = new Date()): Date | null {
  if (a.commitmentStartedAt && a.commitmentStartedAt <= now) return nextAnniversary(a.commitmentStartedAt, now);
  return a.currentPeriodEnd;
}

export async function cancelSubscription(
  ctx: AccessContext,
  dbx: DB = defaultDb,
  now = new Date(),
): Promise<Date | null> {
  guard(ctx);
  const account = await loadLive(ctx, dbx);
  if (account.cancelAt) return account.cancelAt;
  const anniversary =
    account.commitmentStartedAt && account.commitmentStartedAt <= now
      ? nextAnniversary(account.commitmentStartedAt, now)
      : null;
  await stripeRequest(
    "POST",
    `/subscriptions/${account.stripeSubscriptionId}`,
    anniversary
      ? { cancel_at: Math.floor(anniversary.getTime() / 1000), proration_behavior: "none" }
      : { cancel_at_period_end: true },
  );
  await writeAudit(dbx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "billing.cancel",
    entityType: "billing_account",
    entityId: ctx.organizationId,
    after: { cancelAt: cancellationDate(account, now)?.toISOString() ?? null },
  });
  await syncSubscription(account.stripeSubscriptionId, dbx);
  return (await billingAccount(ctx.organizationId, dbx))?.cancelAt ?? null;
}

/** Annule la résiliation prévue : l'abonnement continue comme avant. */
export async function resumeSubscription(ctx: AccessContext, dbx: DB = defaultDb) {
  guard(ctx);
  const account = await loadLive(ctx, dbx);
  if (!account.cancelAt) return;
  const sub = await stripeRequest<Subscription>("GET", `/subscriptions/${account.stripeSubscriptionId}`);
  await stripeRequest(
    "POST",
    `/subscriptions/${account.stripeSubscriptionId}`,
    sub.cancel_at_period_end ? { cancel_at_period_end: false } : { cancel_at: "" },
  );
  await writeAudit(dbx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "billing.resume",
    entityType: "billing_account",
    entityId: ctx.organizationId,
    before: { cancelAt: account.cancelAt.toISOString() },
  });
  await syncSubscription(account.stripeSubscriptionId, dbx);
}

/** Espace de facturation de Stripe : factures PDF, carte ou IBAN. La résiliation reste dans ALTAIR (règle de l'engagement). */
export async function openBillingPortal(
  ctx: AccessContext,
  appUrl: string,
  dbx: DB = defaultDb,
): Promise<{ url: string }> {
  guard(ctx);
  const account = await load(ctx, dbx);
  if (!account.stripeCustomerId) throw new BillingError("Aucune facture pour le moment.");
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

/* ------------------------------------------------- État recopié de Stripe ------------------------------------------------- */

/**
 * Relit un abonnement chez Stripe et recopie son état. L'organisation vient de l'abonnement et doit être celle du client
 * Stripe enregistré ici : un événement étranger ou mal rattaché n'écrit rien.
 */
export async function syncSubscription(
  subscriptionId: string,
  dbx: DB = defaultDb,
  now = new Date(),
): Promise<boolean> {
  if (!/^sub_[A-Za-z0-9]{3,200}$/.test(subscriptionId)) return false;
  const sub = await stripeRequest<Subscription>("GET", `/subscriptions/${subscriptionId}`);
  const organizationId = sub.metadata.organization_id ?? "";
  if (!z.string().uuid().safeParse(organizationId).success) return false;
  // Événement de Stripe, hors de toute session : l'organisation est vérifiée par le client Stripe enregistré.
  return withoutTenant(() =>
    dbx.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(B)
        .where(and(eq(B.organizationId, organizationId), eq(B.stripeCustomerId, sub.customer)))
        .for("update");
      if (!row) return false;
      // Fin tardive d'un ancien abonnement : elle ne remplace pas celui qui est en place.
      if (
        row.stripeSubscriptionId &&
        row.stripeSubscriptionId !== sub.id &&
        isLive(row.status) &&
        !isLive(sub.status)
      ) {
        return false;
      }
      const wanted = (sub.metadata.packs ?? "").split(",");
      const packs = PACK_CODES.filter((c) => wanted.includes(c));
      const item = sub.items.data[0];
      const quantity = item?.quantity ?? 0;
      const next = {
        stripeSubscriptionId: sub.id,
        status: sub.status,
        packs,
        establishments:
          packs.length === 0 ? null : formulaFor(packs) === "complet" ? quantity : Math.floor(quantity / packs.length),
        commitmentStartedAt:
          sub.metadata.engagement === "1an"
            ? (row.stripeSubscriptionId === sub.id && row.commitmentStartedAt) ||
              // Souscrit pendant la période gratuite : l'engagement part du premier paiement ; pris plus tard : d'aujourd'hui.
              (sub.trial_end && sub.trial_end * 1000 > now.getTime()
                ? date(sub.trial_end)
                : row.stripeSubscriptionId === sub.id
                  ? now
                  : date(sub.start_date))
            : null,
        currentPeriodEnd: date(item?.current_period_end),
        cancelAt: isLive(sub.status)
          ? date(sub.cancel_at ?? (sub.cancel_at_period_end ? item?.current_period_end : null))
          : null,
        pastDueSince: sub.status === "past_due" ? (row.pastDueSince ?? now) : null,
        checkoutSessionId: null,
        updatedAt: now,
      };
      await tx.update(B).set(next).where(eq(B.organizationId, organizationId));
      if (isLive(sub.status) && packs.length)
        await tx
          .update(schema.organizations)
          .set({ modulePacks: packsIncluded(packs), modulesChosenAt: now })
          .where(eq(schema.organizations.id, organizationId));
      if (row.status !== sub.status || row.stripeSubscriptionId !== sub.id)
        await writeAudit(tx, {
          organizationId,
          userId: null,
          action: "billing.status",
          entityType: "billing_account",
          entityId: organizationId,
          before: { status: row.status },
          after: { status: sub.status, packs },
        });
      return true;
    }),
  );
}

const EVENTS_SUBSCRIPTION = new Set([
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
]);
type StripeEvent = {
  type?: string;
  data?: {
    object?: {
      id?: string;
      subscription?: string | null;
      parent?: { subscription_details?: { subscription?: string | null } | null } | null;
    };
  };
};

/** Événement signé de Stripe : retrouve l'abonnement concerné et relit son état. Les autres événements sont ignorés. */
export async function handleStripeEvent(event: StripeEvent, dbx: DB = defaultDb): Promise<boolean> {
  const o = event.data?.object;
  const type = event.type ?? "";
  const id = EVENTS_SUBSCRIPTION.has(type)
    ? o?.id
    : type === "checkout.session.completed"
      ? o?.subscription
      : ["invoice.paid", "invoice.payment_failed", "invoice.finalization_failed"].includes(type)
        ? o?.parent?.subscription_details?.subscription
        : null;
  return id ? syncSubscription(id, dbx) : false;
}

/** Établissement ajouté ou retiré : la quantité facturée suit, au prorata. */
export async function syncEstablishments(account: BillingAccount, dbx: DB = defaultDb): Promise<boolean> {
  if (!account.stripeSubscriptionId || !isLive(account.status) || !account.packs?.length) return false;
  const establishments = await establishmentCount(account.organizationId, dbx);
  if (!establishments || establishments === account.establishments) return false;
  const packs = PACK_CODES.filter((c) => account.packs!.includes(c));
  await applyItems(
    account.stripeSubscriptionId,
    account.organizationId,
    { packs, establishments, commitment: !!account.commitmentStartedAt },
    false,
  );
  await writeAudit(dbx, {
    organizationId: account.organizationId,
    userId: null,
    action: "billing.establishments",
    entityType: "billing_account",
    entityId: account.organizationId,
    before: { establishments: account.establishments },
    after: { establishments },
  });
  return syncSubscription(account.stripeSubscriptionId, dbx);
}

/** Fermeture définitive du compte : plus aucun prélèvement ne doit partir après l'effacement des données. */
export async function endSubscriptionForErasure(organizationId: string, dbx: DB = defaultDb): Promise<void> {
  const account = await billingAccount(organizationId, dbx);
  if (!account?.stripeSubscriptionId || !(isLive(account.status) || account.status === "unpaid")) return;
  try {
    await stripeRequest("DELETE", `/subscriptions/${account.stripeSubscriptionId}`);
  } catch (e) {
    // Déjà terminé chez Stripe : c'est l'état voulu. Toute autre panne reporte l'effacement à la passe suivante.
    if (!(e instanceof StripeError) || e.status !== 404) throw e;
  }
}
