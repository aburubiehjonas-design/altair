/**
 * Abonnement d'un compte chez Stripe, côté membre : moyen de paiement (carte ou prélèvement SEPA), changement de modules,
 * résiliation, facture à régler, espace de facturation. Seul le propriétaire du compte y accède.
 *
 * Chaque établissement a son abonnement et sa facture, au nom de sa société. Une société donne son moyen de paiement une
 * fois, sur la page de Stripe ; il sert à tous ses établissements.
 *
 * Chaque action verrouille la fiche du compte, agit chez Stripe, puis relit l'état (`subscription-sync.ts`). Aucune donnée
 * de carte ni d'IBAN ne passe par ALTAIR.
 */
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { writeAudit } from "@/lib/services/core/audit";
import { assertNotAssistance } from "@/lib/services/core/assistance-guard";
import { PACK_CODES, type PackCode } from "@/lib/modules/packs";
import { groupEligible, priceLabel, quote } from "@/lib/billing/pricing";
import { MARK, disputedSince, isLive } from "@/lib/billing/state";
import { StripeError, paymentReady, stripeRequest } from "@/lib/billing/stripe-client";
import { Money } from "@/lib/finance/money";
import { isValidSiren } from "@/lib/structure/identifiers";
import { einvoiceFailed, einvoicesOf } from "./einvoices";
import type { BillingAccount } from "./offer";
import { formerDebts, rememberTrial } from "./trials";
import {
  ensurePayer,
  invoiceSubscription,
  openSubscriptions,
  stopSubscription,
  unpaidInvoices,
  type Invoice,
  type List,
  type Session,
} from "./stripe-objects";
import {
  BillingError,
  alignDiscounts,
  applyTarget,
  coverPlaces,
  currentChoice,
  isSessionId,
  linesOf,
  payersOf,
  placesOf,
  raiseAlert,
  reload,
  settleSession,
  summarize,
  syncLocked,
  uncovered,
  withAccount,
  type Line,
  type Tx,
} from "./subscription-sync";

export { BillingError };

const P = schema.billingPayers;
const PATH = "/administration/abonnement";
const choiceSchema = z.object({
  packs: z.array(z.enum(PACK_CODES)).min(1, "Choisissez au moins un module.").max(PACK_CODES.length),
  /** Moyen de paiement choisi sur la page d'ALTAIR : la page de Stripe ne demande que celui-là. */
  method: z.enum(["sepa_debit", "card"]).optional(),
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

/** Vérifie le droit, puis exécute `fn` avec la fiche du compte verrouillée. */
async function locked<T>(ctx: AccessContext, dbx: DB, fn: (tx: Tx, account: BillingAccount) => Promise<T>): Promise<T> {
  guard(ctx);
  const r = await withAccount(ctx.organizationId, dbx, async (tx, account) => ({ value: await fn(tx, account) }));
  if (!r) throw new BillingError("Votre compte n'est pas concerné par l'abonnement pour le moment.");
  return r.value;
}

const lockedLive = <T>(
  ctx: AccessContext,
  dbx: DB,
  fn: (tx: Tx, account: BillingAccount, live: Line[]) => Promise<T>,
): Promise<T> =>
  locked(ctx, dbx, async (tx, account) => {
    const live = (await linesOf(tx, ctx.organizationId)).filter((l) => isLive(l.status));
    if (!live.length) throw new BillingError("Aucun abonnement en cours.");
    return fn(tx, account, live);
  });

function checked(input: SubscriptionChoice): { packs: PackCode[]; method: "sepa_debit" | "card" | undefined } {
  const parsed = choiceSchema.safeParse(input);
  if (!parsed.success) throw new BillingError(parsed.error.issues[0]?.message ?? "Choix invalide.");
  return { packs: PACK_CODES.filter((c) => parsed.data.packs.includes(c)), method: parsed.data.method };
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

/**
 * Même geste sur plusieurs abonnements : une panne sur l'un n'empêche pas les autres, et ce qui a été fait est relu et
 * enregistré. L'erreur est rendue, à lever après l'enregistrement.
 */
async function eachLine(tx: Tx, account: BillingAccount, lines: Line[], fn: (l: Line, i: number) => Promise<void>) {
  let error: unknown = null;
  for (const [i, l] of lines.entries())
    try {
      await fn(l, i);
    } catch (e) {
      error ??= e;
      console.error("[abonnement] un établissement en échec", l.stripeSubscriptionId, e);
    }
  await syncLocked(
    tx,
    account,
    lines.map((l) => l.stripeSubscriptionId),
  );
  return error;
}
const PARTIAL = "Le service de paiement n'a pas répondu jusqu'au bout. Rechargez la page, puis réessayez.";

/* ----------------------------------------------------- S'abonner ----------------------------------------------------- */

const DEBT = "Une facture reste à régler : réglez-la d'abord avec le bouton « Régler la facture ».";
const FORMER_DEBT =
  "Une facture d'un ancien compte de votre entreprise reste à régler. Payez-la avec le lien reçu par e-mail, puis réessayez. Lien introuvable ou erreur : écrivez à l'assistance.";
const DISPUTE = "Un paiement a été contesté auprès de votre banque : écrivez à l'assistance pour le régler.";
const CANCELLED = "Une résiliation est prévue : annulez-la d'abord.";
const day = (d: Date) =>
  d.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "long", year: "numeric" });

/** Client Stripe d'un ancien compte de la même entreprise qui doit encore de l'argent, relu chez Stripe ; sinon null. */
async function formerDebt(tx: Tx, account: BillingAccount): Promise<string | null> {
  if (account.reminders[MARK.debtAllowed]) return null;
  const own = (await payersOf(tx, account.organizationId)).map((p) => p.stripeCustomerId);
  const debts = await formerDebts(tx, account.organizationId, own);
  for (const [customer, kind] of Object.entries(debts))
    if (kind === "litige" || (await unpaidInvoices(customer)).length) return customer;
  return null;
}

/**
 * Abonne tous les établissements du compte. Une société sans moyen de paiement passe d'abord par la page de Stripe (une
 * adresse est rendue) ; il n'y a plus de page à ouvrir quand toutes en ont un (`url` vide). Pendant la période gratuite,
 * le premier paiement attend sa fin.
 */
export async function startCheckout(
  ctx: AccessContext,
  input: SubscriptionChoice,
  appUrl: string,
  dbx: DB = defaultDb,
  now = new Date(),
): Promise<{ url: string | null }> {
  // « deja » : un paiement fait dans un autre onglet vient d'être repris ; il doit être enregistré avant le message.
  const r = await locked(ctx, dbx, async (tx, first) => {
    const org = ctx.organizationId;
    if (disputedSince(first.disputes)) throw new BillingError(DISPUTE);
    const wanted = checked(input);
    const places = await placesOf(tx, org);
    if (!places.length) throw new BillingError("Créez d'abord votre établissement.");
    const missing = async () => uncovered(places, await linesOf(tx, org));
    const before = (await missing()).length;
    if (!before) throw new BillingError("Vous avez déjà un abonnement : modifiez-le ci-dessous.");
    if (first.cancelAt) throw new BillingError(CANCELLED);
    const anonymous = uncovered(places, await linesOf(tx, org)).find((p) => !isValidSiren(p.siren));
    if (anonymous)
      throw new BillingError(
        anonymous.siren
          ? `Le SIREN de ${anonymous.company} n'est pas valide : corrigez-le dans Mes restaurants, il est obligatoire sur la facture.`
          : `Ajoutez d'abord le SIREN de ${anonymous.company} dans Mes restaurants : il est obligatoire sur la facture.`,
      );

    // Fermer son compte et en ouvrir un autre n'efface pas ce qui est dû.
    const former = await formerDebt(tx, first);
    if (former) {
      await tx
        .update(schema.billingAccounts)
        .set({ reminders: { ...first.reminders, [MARK.debt]: now.toISOString() } })
        .where(eq(schema.billingAccounts.organizationId, org));
      await raiseAlert(
        tx,
        org,
        `Abonnement refusé : cette entreprise doit encore de l'argent avec un ancien compte (${former}). Une facture réglée ou annulée dans Stripe débloque le compte toute seule ; sinon, cliquez sur « Autoriser l'abonnement ».`,
      );
      return { kind: "dette" as const };
    }
    await rememberTrial(tx, org, first.freeUntil);

    // Une seule page de paiement à la fois ; et rien de fait ailleurs qui n'aurait pas encore été enregistré.
    for (const p of await payersOf(tx, org)) {
      await settleSession(tx, first, p, true, now);
      const open = await openSubscriptions(p.stripeCustomerId);
      await syncLocked(
        tx,
        first,
        open.map((s) => s.id),
        now,
      );
    }
    let todo = await missing();
    if (todo.length < before) return { kind: "deja" as const };
    const payers = await payersOf(tx, org);
    // Premier débit refusé il y a moins d'un jour : sa facture se règle, elle n'est pas demandée une seconde fois.
    const lines = await linesOf(tx, org);
    // Une dette se règle avant de reprendre : arrêter de payer puis se réabonner n'efface rien. Un prélèvement encore en
    // route chez la banque n'est pas une dette.
    const { pastDueSince } = await summarize(tx, org, now);
    if (lines.some((l) => l.status === "incomplete") || pastDueSince) throw new BillingError(DEBT);

    const choice = await currentChoice(tx, org, {
      packs: wanted.packs,
      chosenAt: Math.floor(now.getTime() / 1000),
    });
    const next = todo.find((p) => !payers.some((x) => x.companyId === p.companyId && x.method));
    if (!next) {
      await coverPlaces(tx, first, choice, { auto: false }, now);
      await alignDiscounts(tx, first, now);
      await summarize(tx, org, now);
      await audit(tx, ctx, "billing.subscribe", { after: { packs: choice.packs, establishments: todo.length } });
      return { kind: "ouvert" as const, url: null };
    }

    // Ce qui sera abonné au retour : cette société, et celles qui ont déjà leur moyen de paiement.
    todo = todo.filter(
      (p) => p.companyId === next.companyId || payers.some((x) => x.companyId === p.companyId && x.method),
    );
    const renewing = lines.filter((l) => isLive(l.status) && !l.cancelAt).length;
    const payer = await ensurePayer(tx, org, next.companyId, ctx.userId);
    const q = quote(choice.packs, todo.length, groupEligible(renewing + todo.length));
    const free = first.freeUntil > now;
    const session = (types: string[]) => ({
      mode: "setup",
      locale: "fr",
      currency: "eur",
      customer: payer.stripeCustomerId,
      customer_update: { address: "auto" },
      client_reference_id: org,
      allowed_payment_method_types: types,
      billing_address_collection: "required",
      // Le montant n'apparaît pas tout seul sur cette page : il est écrit au-dessus du bouton.
      custom_text: {
        submit: {
          message:
            `${next.company} : ${priceLabel(q.ht)} HT, soit ${priceLabel(q.ttc)} TTC par mois pour ${todo.map((p) => p.name).join(", ")}. ${free ? `Premier paiement le ${day(first.freeUntil)}.` : "Premier paiement aujourd'hui."} Sans engagement.`.slice(
              0,
              1200,
            ),
        },
      },
      metadata: {
        organization_id: org,
        company_id: next.companyId,
        packs: choice.packs.join(","),
        choisi_le: choice.chosenAt,
      },
      success_url: `${appUrl}${PATH}?paiement=ok&session={CHECKOUT_SESSION_ID}`,
      cancel_url: `${appUrl}${PATH}?paiement=abandon`,
    });
    const open = (types: string[]) => stripeRequest<Session>("POST", "/checkout/sessions", session(types));
    // Moyen refusé par Stripe (prélèvement pas encore activé sur le compte d'AJM) : la page propose les deux.
    const both = ["card", "sepa_debit"];
    const s = wanted.method
      ? await open([wanted.method]).catch((e) => {
          if (e instanceof StripeError && e.status === 400) return open(both);
          throw e;
        })
      : await open(both);
    if (!s.url) throw new BillingError("La page de paiement ne s'est pas ouverte. Réessayez.");
    await tx.update(P).set({ checkoutSessionId: s.id }).where(eq(P.id, payer.id));
    await audit(tx, ctx, "billing.checkout", {
      after: { company: next.company, packs: choice.packs, establishments: todo.length, ht: q.ht.toFixed() },
    });
    return { kind: "ouvert" as const, url: s.url };
  });
  if (r.kind === "dette") throw new BillingError(FORMER_DEBT);
  if (r.kind === "deja")
    throw new BillingError("Votre paiement est déjà enregistré : rechargez cette page pour voir votre abonnement.");
  return { url: r.url };
}

/** Retour de la page de paiement : l'état est relu tout de suite, sans attendre l'événement de Stripe. */
export async function finishCheckout(ctx: AccessContext, sessionId: string, dbx: DB = defaultDb): Promise<boolean> {
  if (!isSessionId(sessionId)) return false;
  return locked(ctx, dbx, async (tx, account) => {
    const payer = (await payersOf(tx, ctx.organizationId)).find((p) => p.checkoutSessionId === sessionId);
    if (payer && (await settleSession(tx, account, payer, false))) {
      await alignDiscounts(tx, account, new Date());
      await summarize(tx, ctx.organizationId, new Date());
    }
    return isLive((await reload(tx, ctx.organizationId)).status);
  });
}

/* ------------------------------------------------ Modifier et résilier ------------------------------------------------ */

/**
 * Change les modules, les mêmes pour tous les établissements. Le premier débit refusé annule tout ; une fois qu'un
 * établissement a payé, les autres suivent et une facture refusée reste due (quatorze jours pour la régler).
 */
export async function changeSubscription(ctx: AccessContext, input: SubscriptionChoice, dbx: DB = defaultDb) {
  await lockedLive(ctx, dbx, async (tx, account, live) => {
    if (account.pastDueSince || account.status === "past_due") throw new BillingError(DEBT);
    if (disputedSince(account.disputes)) throw new BillingError(DISPUTE);
    if (account.cancelAt) throw new BillingError(CANCELLED);
    const { packs } = checked(input);
    const chosenAt = Math.max(
      Math.floor(Date.now() / 1000),
      ...live.map((l) => Math.floor(l.chosenAt.getTime() / 1000) + 1),
    );
    const lines = live.filter((l) => !l.cancelAt);
    await applyTarget(lines[0]!.stripeSubscriptionId, packs, { strict: true, chosenAt });
    // Le choix est enregistré chez Stripe : en cas de panne ici, la passe automatique termine les autres établissements.
    await eachLine(tx, account, lines, (l, i) =>
      i ? applyTarget(l.stripeSubscriptionId, packs, { strict: false, chosenAt }) : Promise.resolve(),
    );
    await audit(tx, ctx, "billing.change", { before: { packs: account.packs }, after: { packs } });
  });
}

/** Résilie tous les établissements : fin de la période gratuite ou du mois déjà payé, sans frais. */
export async function cancelSubscription(ctx: AccessContext, dbx: DB = defaultDb): Promise<Date | null> {
  const r = await lockedLive(ctx, dbx, async (tx, account, live) => {
    const error = await eachLine(tx, account, live, async (l) => {
      await stripeRequest("POST", `/subscriptions/${l.stripeSubscriptionId}`, {
        cancel_at_period_end: true,
        metadata: { resilie: "oui" },
      });
    });
    const { cancelAt } = await reload(tx, ctx.organizationId);
    await audit(tx, ctx, "billing.cancel", { after: { cancelAt: cancelAt?.toISOString() ?? null } });
    return { error, cancelAt };
  });
  if (r.error) throw new BillingError(PARTIAL);
  return r.cancelAt;
}

/** Annule la résiliation prévue : les abonnements des établissements toujours là continuent comme avant. */
export async function resumeSubscription(ctx: AccessContext, dbx: DB = defaultDb) {
  const error = await lockedLive(ctx, dbx, async (tx, account, live) => {
    const places = await placesOf(tx, ctx.organizationId);
    const back = live.filter((l) => l.resigned && places.some((p) => p.id === l.establishmentId));
    const failed = await eachLine(tx, account, back, async (l) => {
      await stripeRequest("POST", `/subscriptions/${l.stripeSubscriptionId}`, {
        cancel_at_period_end: false,
        metadata: { resilie: "" },
      });
    });
    await audit(tx, ctx, "billing.resume", { before: { cancelAt: account.cancelAt?.toISOString() ?? null } });
    return failed;
  });
  if (error) throw new BillingError(PARTIAL);
}

/* ------------------------------------------------------ Factures ------------------------------------------------------ */

/** Facture refusée : page de paiement de cette facture, la plus ancienne d'abord. Changer de carte ne suffit pas à la régler. */
export async function openUnpaidInvoice(ctx: AccessContext, dbx: DB = defaultDb): Promise<{ url: string } | null> {
  return locked(ctx, dbx, async (tx, account) => {
    const payers = await payersOf(tx, ctx.organizationId);
    if (!payers.length) throw new BillingError("Aucune facture pour le moment.");
    const owed = (await Promise.all(payers.map((p) => unpaidInvoices(p.stripeCustomerId)))).flat();
    const url = owed.sort((a, b) => a.created - b.created).find((i) => i.hosted_invoice_url)?.hosted_invoice_url;
    if (url) return { url };
    // Réglée entre-temps : l'état est relu et l'accès rouvert.
    const lines = await linesOf(tx, ctx.organizationId);
    await syncLocked(
      tx,
      account,
      lines.map((l) => l.stripeSubscriptionId),
    );
    return null;
  });
}

export type InvoiceRow = {
  id: string;
  number: string | null;
  date: Date;
  place: string;
  ttc: Money;
  /** « En cours » : prélèvement envoyé à la banque, réponse sous quelques jours ouvrés. */
  state: "payee" | "en-cours" | "a-regler" | "annulee";
  pdf: string | null;
  /** Transmise aussi en facture électronique par la plateforme agréée. */
  electronic: boolean;
};

/** Dernières factures de toutes les sociétés du compte, lues chez Stripe, chacune avec son établissement. */
export async function recentInvoices(
  ctx: AccessContext,
  max = 12,
  dbx: DB = defaultDb,
  now = new Date(),
): Promise<InvoiceRow[]> {
  guard(ctx);
  const org = ctx.organizationId;
  const [payers, lines, places, sent] = await Promise.all([
    payersOf(dbx, org),
    linesOf(dbx, org),
    placesOf(dbx, org),
    einvoicesOf(dbx, org),
  ]);
  const lists = await Promise.all(
    payers.map((p) =>
      stripeRequest<List<Invoice>>("GET", "/invoices", { customer: p.stripeCustomerId, limit: max }).then((l) =>
        l.data.map((i) => ({ i, payer: p })),
      ),
    ),
  );
  return lists
    .flat()
    .filter(({ i }) => i.status !== "draft" && i.total > 0)
    .sort((a, b) => b.i.created - a.i.created)
    .slice(0, max)
    .map(({ i, payer }) => {
      const line = lines.find((l) => l.stripeSubscriptionId === invoiceSubscription(i));
      const running =
        i.status === "open" && line?.status === "active" && now.getTime() / 1000 - i.created < 15 * 86_400;
      return {
        id: i.id,
        number: i.number,
        date: new Date(i.created * 1000),
        place: places.find((p) => p.id === line?.establishmentId)?.name ?? payer.name,
        ttc: Money.fromMinor(i.total),
        state: i.status === "paid" ? "payee" : i.status === "void" ? "annulee" : running ? "en-cours" : "a-regler",
        pdf: i.invoice_pdf,
        electronic: sent.some((e) => e.id === i.id && e.sentAt && !einvoiceFailed(e.status)),
      };
    });
}

/** Espace de facturation de Stripe d'une société : factures PDF, carte ou IBAN, adresse. La résiliation reste dans ALTAIR. */
export async function openBillingPortal(
  ctx: AccessContext,
  payerId: string,
  appUrl: string,
  dbx: DB = defaultDb,
): Promise<{ url: string }> {
  guard(ctx);
  const payer = (await payersOf(dbx, ctx.organizationId)).find((p) => p.id === payerId);
  if (!payer) throw new BillingError("Aucune facture pour le moment.");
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
    customer: payer.stripeCustomerId,
    configuration,
    locale: "fr",
    return_url: `${appUrl}${PATH}`,
  });
}

/* ------------------------------------------------ Passe automatique ------------------------------------------------ */

/**
 * Les abonnements suivent les établissements. Supprimé : son abonnement s'arrête à la fin du mois payé. Ajouté : abonné
 * tout de suite avec le moyen de paiement de sa société, au jour près. Modules différents après une panne : alignés sur le
 * dernier choix. Rien n'est facturé tant qu'une facture est en retard ou un paiement contesté.
 */
export async function syncEstablishments(tx: Tx, account: BillingAccount, now: Date): Promise<number | null> {
  const organizationId = account.organizationId;
  const places = await placesOf(tx, organizationId);
  const live = async () => (await linesOf(tx, organizationId)).filter((l) => isLive(l.status));
  const start = await live();
  if (!start.length) return null;
  const gone = start.filter((l) => !l.cancelAt && !places.some((p) => p.id === l.establishmentId));
  let changed = gone.length;

  const blocked = account.pastDueSince || account.collectionPaused || disputedSince(account.disputes);
  if (!blocked && start.some((l) => !l.resigned)) {
    const choice = await currentChoice(tx, organizationId, { packs: [], chosenAt: 0 });
    if (choice.packs.length) {
      for (const l of start.filter((x) => !x.cancelAt && !gone.includes(x) && x.packs.join() !== choice.packs.join())) {
        await applyTarget(l.stripeSubscriptionId, choice.packs, { strict: false, chosenAt: choice.chosenAt });
        await syncLocked(tx, account, [l.stripeSubscriptionId], now);
      }
      changed += await coverPlaces(tx, account, choice, { auto: true }, now);
    }
  }
  // Après les rattachements : ce qui reste sans établissement s'arrête à la fin du mois payé.
  for (const l of (await live()).filter((x) => !x.cancelAt && !places.some((p) => p.id === x.establishmentId))) {
    await stripeRequest("POST", `/subscriptions/${l.stripeSubscriptionId}`, { cancel_at_period_end: true });
    await syncLocked(tx, account, [l.stripeSubscriptionId], now);
  }
  await alignDiscounts(tx, account, now);
  const after = await summarize(tx, organizationId, now);
  if (!changed) return null;
  await writeAudit(tx, {
    organizationId,
    userId: null,
    action: "billing.establishments",
    entityType: "billing_account",
    entityId: organizationId,
    before: { establishments: account.establishments },
    after: { establishments: after.establishments },
  });
  return after.establishments;
}

/** Compte suspendu par ALTAIR : plus aucun mois facturé pendant la suspension ; reprise au retour. */
export async function pauseCollection(tx: Tx, account: BillingAccount, paused: boolean, now: Date): Promise<void> {
  const lines = (await linesOf(tx, account.organizationId)).filter((l) => isLive(l.status) && l.paused !== paused);
  for (const l of lines) {
    await stripeRequest("POST", `/subscriptions/${l.stripeSubscriptionId}`, {
      pause_collection: paused ? { behavior: "void" } : "",
    });
    await syncLocked(tx, account, [l.stripeSubscriptionId], now);
  }
}

/** Arrête tout de suite tous les abonnements du compte. Les factures déjà émises restent dues. */
export async function stopAll(tx: Tx, account: BillingAccount, now: Date): Promise<void> {
  const live = (await linesOf(tx, account.organizationId)).filter((l) => isLive(l.status));
  for (const l of live) await stopSubscription(l.stripeSubscriptionId);
  await syncLocked(
    tx,
    account,
    live.map((l) => l.stripeSubscriptionId),
    now,
  );
}

/** Fermeture définitive du compte : plus aucun prélèvement ne doit partir après l'effacement des données. */
export async function endSubscriptionForErasure(organizationId: string, dbx: DB = defaultDb): Promise<void> {
  await withAccount(organizationId, dbx, async (tx, account) => {
    const payers = await payersOf(tx, organizationId);
    // Sans clé de paiement ni abonnement en cours, il n'y a rien à arrêter : l'effacement ne doit pas rester bloqué.
    if (!payers.length || (!paymentReady() && !isLive(account.status))) return;
    for (const p of payers) {
      // Page de paiement encore ouverte dans un onglet : fermée, elle ne peut plus créer d'abonnement.
      await settleSession(tx, account, p, true);
      const open = await openSubscriptions(p.stripeCustomerId);
      for (const s of open) await stopSubscription(s.id);
      await syncLocked(
        tx,
        account,
        open.map((s) => s.id),
      );
    }
  });
}
