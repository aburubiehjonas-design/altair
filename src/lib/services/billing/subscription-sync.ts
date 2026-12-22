/**
 * État de l'abonnement recopié de Stripe, et ce que le membre a déjà payé pour le mois en cours.
 *
 * Stripe fait foi. Chaque lecture se fait sous le verrou de la fiche du compte : deux événements reçus ensemble, ou un
 * événement pendant une action du membre, ne peuvent pas écrire un état plus ancien par-dessus un plus récent.
 *
 * L'abonnement Stripe porte toujours ce qui sera facturé au prochain mois (la « cible »). Ses métadonnées gardent ce qui
 * est payé pour le mois en cours : un module retiré reste ouvert jusqu'à la fin du mois, et un module ajouté se paie tout
 * de suite. Retirer un module pour en prendre un autre au même prix ne permet donc pas de les utiliser tous.
 */
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { writeAudit } from "@/lib/services/core/audit";
import { DomainError } from "@/lib/errors";
import { PACK_CODES, normalizePacks, type PackCode } from "@/lib/modules/packs";
import { formulaFor, packsIncluded, quote } from "@/lib/billing/pricing";
import { billingState, isLive } from "@/lib/billing/state";
import { StripeError, paymentReady, stripeRequest } from "@/lib/billing/stripe-client";
import type { BillingAccount } from "./offer";
import {
  ensureGroupCoupon,
  ensurePrice,
  ensureTaxRate,
  openSubscriptions,
  stopSubscription,
  unpaidInvoices,
  type Session,
  type Subscription,
} from "./stripe-objects";

export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
const B = schema.billingAccounts;
const DAY = 86_400_000;

export class BillingError extends DomainError {}

const date = (s: number | null | undefined) => (s ? new Date(s * 1000) : null);
const ids = { sub: /^sub_[A-Za-z0-9_]{3,200}$/, session: /^cs_[A-Za-z0-9_]{5,200}$/ };
export const isSessionId = (id: string) => ids.session.test(id);

/** Modules et établissements : ce qui est facturé, ou déjà payé. */
export type Level = { packs: PackCode[]; establishments: number };

const packList = (v: string | undefined): PackCode[] => {
  const wanted = (v ?? "").split(",");
  return PACK_CODES.filter((c) => wanted.includes(c));
};

/** Verrouille la fiche du compte le temps d'une opération : tout ce qui touche à l'argent passe ici, un seul à la fois. */
export async function withAccount<T>(
  organizationId: string,
  dbx: DB,
  fn: (tx: Tx, account: BillingAccount) => Promise<T>,
): Promise<T | null> {
  return dbx.transaction(async (tx) => {
    const [row] = await tx.select().from(B).where(eq(B.organizationId, organizationId)).for("update");
    return row ? fn(tx, row) : null;
  });
}

export async function reload(tx: Tx, organizationId: string): Promise<BillingAccount> {
  const [row] = await tx.select().from(B).where(eq(B.organizationId, organizationId));
  return row!;
}

/** Ce que dit un abonnement Stripe : cible du prochain mois, niveau payé du mois en cours, engagement. */
export function readSubscription(sub: Subscription) {
  const m = sub.metadata ?? {};
  const item = sub.items.data[0];
  const quantity = item?.quantity ?? 0;
  const packs = packList(m.packs);
  const billed =
    packs.length === 0 ? 0 : formulaFor(packs) === "complet" ? quantity : Math.floor(quantity / packs.length);
  const target: Level = { packs, establishments: Number(m.etablissements) || billed };
  const sameMonth = !!item && m.paye_debut === String(item.current_period_start);
  // Période gratuite : rien n'est payé. Sinon, sans note pour ce mois, le mois a été payé au niveau de la cible.
  const paid: Level | null =
    sub.status === "trialing" || !packs.length
      ? null
      : sameMonth
        ? { packs: packList(m.paye_packs), establishments: Number(m.paye_etablissements) || target.establishments }
        : { packs: packsIncluded(packs), establishments: target.establishments };
  const commitment = m.engagement === "1an";
  // Souscrit avec l'engagement : il part du premier paiement. Pris plus tard : de la date notée, début d'un mois facturé.
  const commitmentStartedAt = commitment ? date(Number(m.engagement_debut) || sub.trial_end || sub.start_date) : null;
  return { item, target, paid, commitment, commitmentStartedAt };
}

const cost = (l: Level) => quote(l.packs, l.establishments, false).gross;
const union = (a: Level, b: Level): Level => ({
  packs: PACK_CODES.filter((c) => a.packs.includes(c) || b.packs.includes(c)),
  establishments: Math.max(a.establishments, b.establishments),
});

/** Ligne facturée d'un abonnement pour un niveau donné. */
async function line(level: Level) {
  const q = quote(level.packs, level.establishments, false);
  return { price: await ensurePrice(q.formula), quantity: q.quantity };
}

/**
 * Amène l'abonnement à une nouvelle cible. Ce qui s'ajoute au mois déjà payé est facturé tout de suite, au jour près ; ce
 * qui se retire ne compte plus à partir du prochain mois, sans avoir.
 *
 * `strict` (demande du membre) : si le paiement ne passe pas, rien ne change. Sinon (établissement ajouté) : la facture
 * reste due et le compte passe en « paiement refusé », avec ses quatorze jours.
 */
export async function applyTarget(
  subscriptionId: string,
  target: Level,
  opts: { strict: boolean; commit?: boolean },
): Promise<void> {
  const path = `/subscriptions/${subscriptionId}`;
  const sub = await stripeRequest<Subscription>("GET", path);
  const { item, paid } = readSubscription(sub);
  if (!item) throw new BillingError("Abonnement illisible : contactez l'assistance.");
  const goal = { packs: target.packs.join(","), etablissements: target.establishments };
  const note = (l: Level) => ({
    paye_debut: item.current_period_start,
    paye_packs: packsIncluded(l.packs).join(","),
    paye_etablissements: l.establishments,
  });
  const items = async (l: Level) => [{ id: item.id, ...(await line(l)) }];
  let level = paid;

  if (paid) {
    const all = union(paid, target);
    if (cost(all).compare(cost(paid)) > 0) {
      const before = { id: item.id, price: item.price.id, quantity: item.quantity ?? 1 };
      // Un module retiré ce mois-ci est déjà payé : on repart du niveau payé pour ne facturer que ce qui est nouveau.
      const base = await line(paid);
      if (base.price !== before.price || base.quantity !== before.quantity)
        await stripeRequest("POST", path, { items: await items(paid), proration_behavior: "none" });
      try {
        await stripeRequest(
          "POST",
          path,
          {
            items: await items(all),
            proration_behavior: "always_invoice",
            payment_behavior: opts.strict ? "error_if_incomplete" : "allow_incomplete",
            metadata: { ...goal, ...note(all) },
          },
          // Le débit d'une carte peut prendre plus que le délai habituel.
          { timeoutMs: 45_000 },
        );
      } catch (e) {
        // Réponse perdue ou paiement refusé : Stripe dit ce qui s'est vraiment passé.
        const now = await stripeRequest<Subscription>("GET", path);
        const wanted = note(all);
        const applied =
          now.metadata?.paye_debut === String(wanted.paye_debut) &&
          now.metadata.paye_packs === wanted.paye_packs &&
          now.metadata.paye_etablissements === String(wanted.paye_etablissements);
        if (!applied) {
          await stripeRequest("POST", path, { items: [before], proration_behavior: "none" });
          if (e instanceof StripeError && e.status === 402)
            throw new BillingError(
              "Votre banque a refusé le paiement : rien n'a changé. Vérifiez votre carte ou votre IBAN dans « Factures et moyen de paiement », puis réessayez.",
            );
          throw e;
        }
      }
      level = { packs: packsIncluded(all.packs), establishments: all.establishments };
      if (!opts.commit && cost(all).equals(cost(target)) && all.packs.join() === target.packs.join()) return;
    }
  }

  const start = sub.status === "trialing" ? sub.trial_end : item.current_period_end;
  await stripeRequest("POST", path, {
    items: await items(target),
    proration_behavior: "none",
    metadata: {
      ...goal,
      ...(level ? note(level) : {}),
      ...(opts.commit ? { engagement: "1an", engagement_debut: start } : {}),
    },
    ...(opts.commit ? { discounts: [{ coupon: await ensureGroupCoupon() }] } : {}),
  });
}

/* ------------------------------------------------------ Lecture ------------------------------------------------------ */

/** Anomalie rare à regarder par le fondateur : affichée dans l'Admin, et envoyée par e-mail à la passe suivante. */
async function raiseAlert(tx: Tx, organizationId: string, text: string) {
  const [row] = await tx.select({ alert: B.alert }).from(B).where(eq(B.organizationId, organizationId));
  if (row?.alert?.includes(text)) return;
  await tx
    .update(B)
    .set({ alert: [row?.alert, text].filter(Boolean).join("\n") })
    .where(eq(B.organizationId, organizationId));
}

/** Arrête ou rouvre les traitements automatiques du compte (e-mails, publications, réponses aux avis) avec son accès. */
export async function refreshService(tx: Tx, organizationId: string, now: Date): Promise<boolean> {
  const O = schema.organizations;
  const [org] = await tx.select({ stopped: O.serviceStoppedAt }).from(O).where(eq(O.id, organizationId));
  const stopped = billingState(await reload(tx, organizationId), now, paymentReady())?.kind === "coupe";
  if (org && stopped !== !!org.stopped)
    await tx
      .update(O)
      .set({ serviceStoppedAt: stopped ? now : null })
      .where(eq(O.id, organizationId));
  return stopped;
}

/** Un prélèvement SEPA peut rester « en cours » plusieurs jours : une facture ouverte n'est une dette qu'au-delà. */
const INVOICE_LATE_DAYS = 15;

async function debtSince(row: BillingAccount, sub: Subscription, now: Date): Promise<Date | null> {
  if (sub.status === "past_due") return row.pastDueSince ?? now;
  if (sub.status === "incomplete" || sub.status === "trialing") return null;
  const owed = await unpaidInvoices(sub.customer);
  // Abonnement actif : payer la dernière facture ne fait pas oublier une plus ancienne.
  const late = isLive(sub.status)
    ? owed.filter((i) => now.getTime() - i.created * 1000 > INVOICE_LATE_DAYS * DAY)
    : owed;
  return late.length ? (row.pastDueSince ?? now) : null;
}

/**
 * Relit un abonnement chez Stripe et recopie son état ; la fiche est déjà verrouillée. L'abonnement doit appartenir au
 * client Stripe de ce compte : un abonnement étranger ou introuvable n'écrit rien.
 */
export async function syncLocked(
  tx: Tx,
  row: BillingAccount,
  subscriptionId: string,
  now = new Date(),
): Promise<boolean> {
  const organizationId = row.organizationId;
  let sub = await readOne(subscriptionId);
  if (!sub || sub.metadata?.organization_id !== organizationId || sub.customer !== row.stripeCustomerId) return false;
  if (row.stripeSubscriptionId && row.stripeSubscriptionId !== sub.id && isLive(row.status)) {
    // Fin tardive d'un ancien abonnement : elle ne remplace pas celui qui est en place.
    if (!isLive(sub.status)) return false;
    const current = await readOne(row.stripeSubscriptionId);
    if (current && isLive(current.status)) {
      // Deux abonnements ouverts pour un seul compte : le membre ne doit payer qu'une fois.
      await stopSubscription(sub.id);
      await raiseAlert(
        tx,
        organizationId,
        `Deux abonnements ouverts en même temps : le second (${sub.id}) a été arrêté. Vérifiez dans Stripe s'il faut le rembourser.`,
      );
      sub = current;
    }
  }
  const s = readSubscription(sub);
  const live = isLive(sub.status);
  await tx
    .update(B)
    .set({
      stripeSubscriptionId: sub.id,
      status: sub.status,
      packs: s.target.packs,
      establishments: s.target.packs.length ? s.target.establishments : null,
      paidPacks: live ? (s.paid?.packs ?? null) : null,
      paidEstablishments: live ? (s.paid?.establishments ?? null) : null,
      unitCents: s.item?.price.unit_amount ?? null,
      commitmentStartedAt: s.commitmentStartedAt,
      currentPeriodEnd: date(s.item?.current_period_end),
      cancelAt: live ? date(sub.cancel_at ?? (sub.cancel_at_period_end ? s.item?.current_period_end : null)) : null,
      pastDueSince: await debtSince(row, sub, now),
      collectionPaused: !!sub.pause_collection,
      checkoutSessionId: null,
      updatedAt: now,
    })
    .where(eq(B.organizationId, organizationId));
  // Période gratuite : rien ne se ferme, les modules choisis s'ajoutent. Ensuite : ceux du mois payé et du prochain mois.
  if (live && s.target.packs.length) {
    const O = schema.organizations;
    const [org] = await tx
      .select({ packs: O.modulePacks, chosen: O.modulesChosenAt })
      .from(O)
      .where(eq(O.id, organizationId));
    const open = s.paid ?? { packs: normalizePacks(org?.packs), establishments: 1 };
    await tx
      .update(O)
      .set({
        modulePacks: PACK_CODES.filter((c) => open.packs.includes(c) || packsIncluded(s.target.packs).includes(c)),
        modulesChosenAt: org?.chosen ?? now,
      })
      .where(eq(O.id, organizationId));
  }
  if (row.status !== sub.status || row.stripeSubscriptionId !== sub.id)
    await writeAudit(tx, {
      organizationId,
      userId: null,
      action: "billing.status",
      entityType: "billing_account",
      entityId: organizationId,
      before: { status: row.status },
      after: { status: sub.status, packs: s.target.packs },
    });
  await refreshService(tx, organizationId, now);
  return true;
}

async function readOne(id: string): Promise<Subscription | null> {
  if (!ids.sub.test(id)) return null;
  try {
    return await stripeRequest<Subscription>("GET", `/subscriptions/${id}`);
  } catch (e) {
    if (e instanceof StripeError && e.status === 404) return null;
    throw e;
  }
}

/** Page de paiement déjà ouverte : payée, son abonnement est repris ; encore ouverte, elle est fermée si `close`. */
export async function settleSession(tx: Tx, row: BillingAccount, close: boolean, now = new Date()): Promise<void> {
  const id = row.checkoutSessionId;
  if (!id) return;
  const read = async (): Promise<Session | null> => {
    try {
      return await stripeRequest<Session>("GET", `/checkout/sessions/${id}`);
    } catch (e) {
      if (e instanceof StripeError && e.status === 404) return null;
      throw e;
    }
  };
  let s = await read();
  if (s?.status === "open") {
    if (!close) return;
    try {
      await stripeRequest("POST", `/checkout/sessions/${id}/expire`);
      s = null;
    } catch (e) {
      // Payée à l'instant : Stripe refuse de la fermer, son abonnement est repris ci-dessous.
      if (!(e instanceof StripeError) || e.status !== 400) throw e;
      s = await read();
      if (s?.status === "open") throw e;
    }
  }
  if (s?.status === "complete" && s.subscription && s.client_reference_id === row.organizationId)
    await syncLocked(tx, row, s.subscription, now);
  await tx.update(B).set({ checkoutSessionId: null }).where(eq(B.organizationId, row.organizationId));
}

/** Relit un abonnement hors de toute session (événement de Stripe) : le compte vient de l'abonnement et est vérifié. */
export async function syncSubscription(id: string, dbx: DB = defaultDb, now = new Date()): Promise<boolean> {
  const sub = await readOne(id);
  const organizationId = sub?.metadata?.organization_id;
  if (!sub || !z.string().uuid().safeParse(organizationId).success) return false;
  return withoutTenant(
    async () => (await withAccount(organizationId!, dbx, (tx, row) => syncLocked(tx, row, sub.id, now))) ?? false,
  );
}

/**
 * Vérification quotidienne d'un compte : paiement dont l'événement s'est perdu, double abonnement, ligne facturée
 * différente de la formule choisie (coupure réseau au milieu d'un changement), remise ou TVA manquante. Tout est remis
 * d'aplomb sans jamais facturer : les corrections valent pour le prochain mois.
 */
export async function reconcile(tx: Tx, account: BillingAccount, now: Date): Promise<void> {
  const organizationId = account.organizationId;
  if (account.stripeCustomerId) {
    await settleSession(tx, account, false, now);
    let row = await reload(tx, organizationId);
    const mine = (await openSubscriptions(account.stripeCustomerId)).filter(
      (s) => s.metadata?.organization_id === organizationId,
    );
    for (const s of mine.filter((x) => isLive(x.status) && x.id !== row.stripeSubscriptionId)) {
      await syncLocked(tx, row, s.id, now);
      row = await reload(tx, organizationId);
    }
    if (row.stripeSubscriptionId) await syncLocked(tx, row, row.stripeSubscriptionId, now);
    const sub = mine.find((s) => s.id === row.stripeSubscriptionId);
    if (sub && isLive(sub.status)) await repair(sub);
  }
  await tx.update(B).set({ checkedAt: now }).where(eq(B.organizationId, organizationId));
}

async function repair(sub: Subscription) {
  const { item, target, commitment } = readSubscription(sub);
  if (!item || !target.packs.length) return;
  const q = quote(target.packs, target.establishments, false);
  const formula = item.price.metadata?.altair;
  // Un tarif posé à la main dans Stripe (sans marque ALTAIR) est laissé tel quel.
  const wrongLine = !!formula && (formula !== q.formula || item.quantity !== q.quantity);
  const noDiscount = commitment && !sub.discounts?.length;
  const noTax = !sub.default_tax_rates?.length;
  if (!wrongLine && !noDiscount && !noTax) return;
  await stripeRequest("POST", `/subscriptions/${sub.id}`, {
    proration_behavior: "none",
    ...(wrongLine ? { items: [{ id: item.id, ...(await line(target)) }] } : {}),
    ...(noDiscount ? { discounts: [{ coupon: await ensureGroupCoupon() }] } : {}),
    ...(noTax ? { default_tax_rates: [await ensureTaxRate()] } : {}),
  });
}

/* ----------------------------------------------------- Événements ----------------------------------------------------- */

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
const INVOICE_EVENTS = [
  "invoice.paid",
  "invoice.payment_failed",
  "invoice.payment_action_required",
  "invoice.finalization_failed",
  "invoice.voided",
  "invoice.marked_uncollectible",
];

/** Événement signé de Stripe : retrouve l'abonnement concerné et relit son état. Les autres événements sont ignorés. */
export async function handleStripeEvent(event: StripeEvent, dbx: DB = defaultDb): Promise<boolean> {
  const o = event.data?.object;
  const type = event.type ?? "";
  if (type.startsWith("charge.dispute.")) return o?.id ? recordDispute(o.id, dbx) : false;
  const id = type.startsWith("customer.subscription.")
    ? o?.id
    : type === "checkout.session.completed"
      ? o?.subscription
      : INVOICE_EVENTS.includes(type)
        ? o?.parent?.subscription_details?.subscription
        : null;
  return id ? syncSubscription(id, dbx) : false;
}

type Dispute = { id: string; status: string; created: number; charge: { customer: string | null } | null };
/** Contestations closes en faveur du vendeur, ou simples demandes d'information : l'argent n'est pas repris. */
const DISPUTE_CLEAR = ["won", "prevented", "warning_needs_response", "warning_under_review", "warning_closed"];

/**
 * Paiement contesté auprès de la banque : l'argent est repris alors que la facture reste « payée » chez Stripe. Le compte
 * garde son accès quatorze jours, puis il est coupé jusqu'au règlement (constaté par le fondateur, ou litige gagné).
 */
export async function recordDispute(disputeId: string, dbx: DB = defaultDb): Promise<boolean> {
  if (!/^(dp|du|pdp)_[A-Za-z0-9_]{3,200}$/.test(disputeId)) return false;
  const d = await stripeRequest<Dispute>("GET", `/disputes/${disputeId}`, { expand: ["charge"] });
  const customer = d.charge?.customer;
  if (!customer) return false;
  return withoutTenant(async () => {
    const [found] = await dbx.select({ id: B.organizationId }).from(B).where(eq(B.stripeCustomerId, customer));
    if (!found) return false;
    await withAccount(found.id, dbx, async (tx, row) => {
      const known = row.disputes[d.id];
      const next = { ...row.disputes };
      if (DISPUTE_CLEAR.includes(d.status)) {
        if (!known) return;
        delete next[d.id];
      } else if (known) return;
      else {
        next[d.id] = { since: new Date(d.created * 1000).toISOString() };
        await raiseAlert(
          tx,
          found.id,
          `Paiement contesté auprès de la banque (${d.id}). Répondez dans Stripe avant la date limite ; une fois réglé avec le membre, cliquez sur « Litige réglé ».`,
        );
      }
      await tx.update(B).set({ disputes: next, updatedAt: new Date() }).where(eq(B.organizationId, found.id));
      await refreshService(tx, found.id, new Date());
    });
    return true;
  });
}
