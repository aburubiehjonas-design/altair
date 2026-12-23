/**
 * État des abonnements recopié de Stripe, et ce que le membre a déjà payé pour le mois en cours.
 *
 * Un abonnement et une facture par établissement ; un client Stripe par société. `billing_accounts` garde le résumé du
 * compte : c'est lui qui ouvre ou coupe l'accès.
 *
 * Stripe fait foi. Chaque lecture se fait sous le verrou de la fiche du compte : deux événements reçus ensemble, ou un
 * événement pendant une action du membre, ne peuvent pas écrire un état plus ancien par-dessus un plus récent.
 *
 * Un abonnement Stripe porte toujours ce qui sera facturé au prochain mois (la « cible »). Ses métadonnées gardent ce qui
 * est payé pour le mois en cours : un module retiré reste ouvert jusqu'à la fin du mois, et un module ajouté se paie tout
 * de suite. Retirer un module pour en prendre un autre au même prix ne permet donc pas de les utiliser tous.
 */
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { writeAudit } from "@/lib/services/core/audit";
import { DomainError } from "@/lib/errors";
import { PACK_CODES, normalizePacks, type PackCode } from "@/lib/modules/packs";
import { formulaFor, groupEligible, packsIncluded, quote } from "@/lib/billing/pricing";
import { MARK, billingState, disputedSince, isLive, missingStart, shortGraceStart } from "@/lib/billing/state";
import { StripeError, paymentReady, stripeRequest } from "@/lib/billing/stripe-client";
import type { BillingAccount } from "./offer";
import { noteDebts, rememberTrial, type Debts } from "./trials";
import {
  INVOICE_FOOTER,
  ensureGroupCoupon,
  ensurePrice,
  ensureTaxRate,
  invoiceSubscription,
  openSubscriptions,
  refreshIdentity,
  refreshMethod,
  stopSubscription,
  everPaid,
  stuckDrafts,
  unpaidInvoices,
  saveMethod,
  type Payer,
  type Session,
  type Subscription,
} from "./stripe-objects";

export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
const B = schema.billingAccounts;
const P = schema.billingPayers;
const L = schema.billingSubscriptions;
export type Line = typeof L.$inferSelect;
const DAY = 86_400_000;

export class BillingError extends DomainError {}

const date = (s: number | null | undefined) => (s ? new Date(s * 1000) : null);
const seconds = (d: Date) => Math.floor(d.getTime() / 1000);
const ids = { sub: /^sub_[A-Za-z0-9_]{3,200}$/, session: /^cs_[A-Za-z0-9_]{5,200}$/ };
export const isSessionId = (id: string) => ids.session.test(id);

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

export const payersOf = (dbx: DB | Tx, organizationId: string): Promise<Payer[]> =>
  dbx.select().from(P).where(eq(P.organizationId, organizationId)).orderBy(P.createdAt, P.id);
export const linesOf = (dbx: DB | Tx, organizationId: string): Promise<Line[]> =>
  dbx.select().from(L).where(eq(L.organizationId, organizationId)).orderBy(L.stripeSubscriptionId);

export type Place = {
  id: string;
  name: string;
  companyId: string;
  company: string;
  siren: string | null;
  siret: string | null;
};
/** Établissements du compte : chacun doit avoir son abonnement. */
export const placesOf = (dbx: DB | Tx, organizationId: string): Promise<Place[]> => {
  const [E, C] = [schema.establishments, schema.companies];
  return dbx
    .select({ id: E.id, name: E.name, companyId: E.companyId, company: C.legalName, siren: C.siren, siret: E.siret })
    .from(E)
    .innerJoin(C, eq(C.id, E.companyId))
    .where(eq(E.organizationId, organizationId))
    .orderBy(E.createdAt, E.id);
};
/** Établissements qui n'ont pas d'abonnement en place. */
export const uncovered = (places: Place[], lines: Line[]): Place[] =>
  places.filter((p) => !lines.some((l) => l.establishmentId === p.id && isLive(l.status)));

/** Ce que dit un abonnement Stripe : cible du prochain mois, et niveau payé du mois en cours. */
export function readSubscription(sub: Subscription) {
  const m = sub.metadata ?? {};
  const item = sub.items.data[0];
  const packs = packList(m.packs);
  const sameMonth = !!item && m.paye_debut === String(item.current_period_start);
  // Période gratuite : rien n'est payé. Sinon, sans note pour ce mois, le mois a été payé au niveau de la cible.
  const paid: PackCode[] | null =
    sub.status === "trialing" || !packs.length ? null : sameMonth ? packList(m.paye_packs) : packsIncluded(packs);
  return {
    item,
    packs,
    paid,
    establishmentId: m.establishment_id ?? "",
    chosenAt: Number(m.choisi_le) || 0,
    resigned: m.resilie === "oui",
  };
}

const cost = (packs: readonly PackCode[]) => quote(packs, 1).ht;

/** Ligne facturée d'un établissement pour ces modules. */
async function price(packs: readonly PackCode[]) {
  const q = quote(packs, 1);
  return { price: await ensurePrice(q.formula), quantity: q.quantity };
}

/**
 * Amène l'abonnement d'un établissement à de nouveaux modules. Ce qui s'ajoute au mois déjà payé est facturé tout de suite,
 * au jour près ; ce qui se retire ne compte plus à partir du prochain mois, sans avoir.
 *
 * `strict` (demande du membre) : si le paiement ne passe pas, rien ne change. Sinon : la facture reste due et le compte
 * passe en « paiement refusé », avec ses quatorze jours.
 */
export async function applyTarget(
  subscriptionId: string,
  target: PackCode[],
  opts: { strict: boolean; chosenAt: number },
): Promise<void> {
  const path = `/subscriptions/${subscriptionId}`;
  const sub = await stripeRequest<Subscription>("GET", path);
  const { item, paid } = readSubscription(sub);
  if (!item) throw new BillingError("Abonnement illisible : contactez l'assistance.");
  const goal = { packs: target.join(","), choisi_le: opts.chosenAt };
  const note = (l: PackCode[]) => ({ paye_debut: item.current_period_start, paye_packs: packsIncluded(l).join(",") });
  const items = async (l: PackCode[]) => [{ id: item.id, ...(await price(l)) }];
  let level = paid;

  if (paid) {
    const all = PACK_CODES.filter((c) => paid.includes(c) || target.includes(c));
    if (cost(all).compare(cost(paid)) > 0) {
      const before = { id: item.id, price: item.price.id, quantity: item.quantity ?? 1 };
      // Un module retiré ce mois-ci est déjà payé : on repart du niveau payé pour ne facturer que ce qui est nouveau.
      const base = await price(paid);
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
          now.metadata?.paye_debut === String(wanted.paye_debut) && now.metadata.paye_packs === wanted.paye_packs;
        if (!applied) {
          await stripeRequest("POST", path, { items: [before], proration_behavior: "none" });
          if (e instanceof StripeError && e.status === 402)
            throw new BillingError(
              "Votre banque a refusé le paiement : rien n'a changé. Vérifiez votre carte ou votre IBAN avec « Changer », puis réessayez.",
            );
          throw e;
        }
      }
      level = packsIncluded(all);
      if (all.join() === target.join()) return;
    }
  }
  await stripeRequest("POST", path, {
    items: await items(target),
    proration_behavior: "none",
    metadata: { ...goal, ...(level ? note(level) : {}) },
  });
}

/* ------------------------------------------------- Créer un abonnement ------------------------------------------------- */

/** Ce qui est écrit sur chaque facture : l'établissement concerné, puis les mentions obligatoires. */
const identity = (place: Place) => ({
  description: `ALTAIR, ${place.name}`.slice(0, 500),
  invoice_settings: {
    footer: INVOICE_FOOTER,
    custom_fields: [
      { name: "Établissement", value: place.name.slice(0, 140) },
      // Les champs d'un abonnement remplacent ceux du client : le SIREN, obligatoire, est donc répété ici.
      ...(place.siren ? [{ name: "SIREN", value: place.siren }] : []),
      ...(place.siret ? [{ name: "SIRET", value: place.siret }] : []),
    ],
  },
});

/**
 * Crée l'abonnement d'un établissement et le débite avec le moyen de paiement de sa société. Pendant la période gratuite,
 * le premier paiement attend sa fin. Quand d'autres établissements paient déjà, la facture tombe le même jour que la leur :
 * le premier débit ne compte que les jours restants.
 */
async function createSubscription(
  organizationId: string,
  payer: Payer,
  place: Place,
  o: { packs: PackCode[]; chosenAt: number; group: boolean; trialEnd: number | null; peer: Line | undefined },
): Promise<string> {
  const existing = async () =>
    (await openSubscriptions(payer.stripeCustomerId)).find((s) => s.metadata?.establishment_id === place.id)?.id;
  // Déjà créé pendant une passe interrompue : repris, jamais créé deux fois.
  const known = await existing();
  if (known) return known;
  const anchor = o.peer
    ? (await stripeRequest<Subscription>("GET", `/subscriptions/${o.peer.stripeSubscriptionId}`)).billing_cycle_anchor
    : null;
  const at = anchor ? new Date(anchor * 1000) : null;
  const params = {
    customer: payer.stripeCustomerId,
    items: [await price(o.packs)],
    default_tax_rates: [await ensureTaxRate()],
    ...(o.group ? { discounts: [{ coupon: await ensureGroupCoupon() }] } : {}),
    ...(o.trialEnd
      ? { trial_end: o.trialEnd }
      : at
        ? {
            billing_cycle_anchor_config: {
              day_of_month: at.getUTCDate(),
              hour: at.getUTCHours(),
              minute: at.getUTCMinutes(),
              second: at.getUTCSeconds(),
            },
            proration_behavior: "create_prorations",
          }
        : {}),
    payment_behavior: "allow_incomplete",
    off_session: true,
    ...identity(place),
    metadata: {
      organization_id: organizationId,
      establishment_id: place.id,
      packs: o.packs.join(","),
      choisi_le: o.chosenAt,
    },
  };
  try {
    return (await stripeRequest<Subscription>("POST", "/subscriptions", params, { timeoutMs: 45_000 })).id;
  } catch (e) {
    // Réponse perdue : l'abonnement existe peut-être déjà.
    const made = e instanceof StripeError && e.status === 0 ? await existing() : null;
    if (made) return made;
    throw e;
  }
}

/** Rattache à un nouvel établissement l'abonnement déjà payé d'un établissement supprimé de la même société. */
async function transfer(line: Line, place: Place) {
  await stripeRequest("POST", `/subscriptions/${line.stripeSubscriptionId}`, {
    cancel_at_period_end: false,
    ...identity(place),
    metadata: { establishment_id: place.id },
  });
}

/**
 * Donne un abonnement à chaque établissement qui n'en a pas et dont la société a un moyen de paiement. Renvoie le nombre
 * d'abonnements créés. Une société qui n'a pas encore payé garde ses établissements « sans abonnement ».
 */
export async function coverPlaces(
  tx: Tx,
  row: BillingAccount,
  choice: { packs: PackCode[]; chosenAt: number },
  opts: { auto: boolean },
  now: Date,
): Promise<number> {
  const organizationId = row.organizationId;
  const places = await placesOf(tx, organizationId);
  const payers = await payersOf(tx, organizationId);
  let lines = await linesOf(tx, organizationId);
  const failed = (p: Place) =>
    lines.some(
      (l) =>
        l.establishmentId === p.id && ["incomplete", ...(opts.auto ? ["incomplete_expired"] : [])].includes(l.status),
    );
  const todo = uncovered(places, lines).flatMap((place) => {
    const payer = payers.find((p) => p.companyId === place.companyId && p.method);
    // Premier débit refusé : le membre règle lui-même, la passe automatique ne redemande pas la banque chaque jour.
    return payer && !failed(place) ? [{ place, payer }] : [];
  });
  const renewing = lines.filter((l) => isLive(l.status) && !l.cancelAt).length;
  const group = groupEligible(renewing + todo.length);
  let done = 0;
  for (const { place, payer } of todo) {
    const live = lines.filter((l) => isLive(l.status));
    const orphan = live.find(
      (l) => l.payerId === payer.id && !l.resigned && !places.some((p) => p.id === l.establishmentId),
    );
    if (orphan) {
      await transfer(orphan, place);
      await syncLine(tx, row, orphan.stripeSubscriptionId, now);
    } else {
      const trial = live.find((l) => l.status === "trialing")?.currentPeriodEnd ?? row.freeUntil;
      const id = await createSubscription(organizationId, payer, place, {
        ...choice,
        group,
        trialEnd: trial > now ? seconds(trial) : null,
        peer: live.find((l) => l.status !== "trialing"),
      });
      await syncLine(tx, row, id, now);
    }
    lines = await linesOf(tx, organizationId);
    done++;
  }
  return done;
}

/* ------------------------------------------------------ Lecture ------------------------------------------------------ */

/** Anomalie rare à regarder par le fondateur : affichée dans l'Admin, et envoyée par e-mail à la passe suivante. */
export async function raiseAlert(tx: Tx, organizationId: string, text: string) {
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

/** Un prélèvement SEPA reste « en cours » plusieurs jours : une facture ouverte n'est une dette qu'au-delà. */
const INVOICE_LATE_DAYS = 15;

/** Sociétés du compte qui doivent de l'argent, même pour un établissement supprimé depuis. */
async function owing(payers: Payer[], lines: Line[], now: Date): Promise<Payer[]> {
  const status = new Map(lines.map((l) => [l.stripeSubscriptionId, l.status]));
  const late = async (p: Payer) => {
    if (lines.some((l) => l.status === "past_due" && l.payerId === p.id)) return true;
    for (const i of await unpaidInvoices(p.stripeCustomerId)) {
      const of = status.get(invoiceSubscription(i) ?? "");
      // Premier débit pas encore passé : Stripe annule lui-même la facture au bout de 23 heures.
      if (of === "incomplete" || of === "incomplete_expired") continue;
      // Abonnement actif : payer la dernière facture ne fait pas oublier une plus ancienne.
      if (!isLive(of) || now.getTime() - i.created * 1000 > INVOICE_LATE_DAYS * DAY) return true;
    }
    return false;
  };
  const all = await Promise.all(payers.map(late));
  return payers.filter((_, i) => all[i]);
}

/** Dette notée sur l'entreprise elle-même, pour qu'un nouveau compte ne l'efface pas (`startCheckout`). */
async function rememberDebts(tx: Tx, account: BillingAccount, payers: Payer[], late: Payer[], now: Date) {
  const disputed = !!disputedSince(account.disputes);
  const owed: Debts = Object.fromEntries([
    ...(disputed ? payers : []).map((p) => [p.stripeCustomerId, "litige"]),
    ...late.map((p) => [p.stripeCustomerId, "facture"]),
  ]);
  await noteDebts(
    tx,
    account,
    payers.map((p) => p.stripeCustomerId),
    owed,
    now,
  );
}

/** Litige ouvert ou réglé : la dette notée sur l'entreprise suit. */
export async function refreshDebts(tx: Tx, organizationId: string, now: Date): Promise<void> {
  const payers = await payersOf(tx, organizationId);
  const late = await owing(payers, await linesOf(tx, organizationId), now);
  await rememberDebts(tx, await reload(tx, organizationId), payers, late, now);
}

/**
 * Début du délai d'une facture refusée. Un compte qui n'a encore jamais rien payé (premier prélèvement rejeté) n'a que
 * trois jours : quatorze seraient deux semaines offertes à qui donne un IBAN vide.
 */
async function lateStart(payers: Payer[], now: Date): Promise<Date> {
  for (const p of payers) if (await everPaid(p.stripeCustomerId)) return now;
  return shortGraceStart(now);
}

/** Du plus gênant au plus simple : le statut du compte est celui de son abonnement le plus mal en point. */
const WORST = ["past_due", "active", "trialing", "unpaid", "canceled"];

/** Recalcule le résumé du compte à partir de ses abonnements : accès, modules ouverts, dette, prochain paiement. */
export async function summarize(tx: Tx, organizationId: string, now: Date): Promise<BillingAccount> {
  const before = await reload(tx, organizationId);
  const lines = await linesOf(tx, organizationId);
  const payers = await payersOf(tx, organizationId);
  const live = lines.filter((l) => isLive(l.status));
  const renewing = live.filter((l) => !l.cancelAt);
  const status = WORST.find((s) => lines.some((l) => l.status === s)) ?? null;
  const last = [...(live.length ? live : lines)].sort((a, b) => b.chosenAt.getTime() - a.chosenAt.getTime())[0];
  const packs = PACK_CODES.filter((c) => last?.packs.includes(c));
  const paidPacks = PACK_CODES.filter((c) => live.some((l) => l.paidPacks?.includes(c)));
  const min = (d: (Date | null)[]) => d.reduce<Date | null>((a, b) => (!a || (b && b < a) ? b : a), null);
  const late = await owing(payers, lines, now);
  const missing =
    live.length > 0 && now >= before.freeUntil && uncovered(await placesOf(tx, organizationId), lines).length > 0;
  const delay = missing && !before.missingSince ? missingStart(before.reminders, now) : null;
  await tx
    .update(B)
    .set({
      status,
      packs: packs.length ? packs : before.packs,
      establishments: renewing.length || live.length || null,
      currentPeriodEnd: min((renewing.length ? renewing : live).map((l) => l.currentPeriodEnd)),
      paidPacks: paidPacks.length ? paidPacks : null,
      unitCents: last?.unitCents ?? null,
      cancelAt:
        live.length && !renewing.length
          ? live.reduce((d, l) => (l.cancelAt! > d ? l.cancelAt! : d), new Date(0))
          : null,
      pastDueSince: late.length ? (before.pastDueSince ?? (await lateStart(payers, now))) : null,
      // Compte arrêté puis repris : les quatorze jours d'un établissement jamais abonné ne recommencent pas.
      missingSince: missing ? (before.missingSince ?? delay!.since) : live.length ? null : before.missingSince,
      ...(delay?.first
        ? { reminders: sql`${B.reminders} || ${JSON.stringify({ [MARK.missing]: now.toISOString() })}::jsonb` }
        : {}),
      collectionPaused: live.some((l) => l.paused),
      updatedAt: now,
    })
    .where(eq(B.organizationId, organizationId));
  await rememberDebts(tx, before, payers, late, now);
  // Période gratuite : rien ne se ferme, les modules choisis s'ajoutent. Ensuite : ceux du mois payé et du prochain mois.
  if (live.length && packs.length) {
    const O = schema.organizations;
    const [org] = await tx
      .select({ packs: O.modulePacks, chosen: O.modulesChosenAt })
      .from(O)
      .where(eq(O.id, organizationId));
    const open = paidPacks.length ? paidPacks : normalizePacks(org?.packs);
    await tx
      .update(O)
      .set({
        modulePacks: PACK_CODES.filter((c) => open.includes(c) || packsIncluded(packs).includes(c)),
        modulesChosenAt: org?.chosen ?? now,
      })
      .where(eq(O.id, organizationId));
  }
  if (before.status !== status)
    await writeAudit(tx, {
      organizationId,
      userId: null,
      action: "billing.status",
      entityType: "billing_account",
      entityId: organizationId,
      before: { status: before.status },
      after: { status, packs },
    });
  await refreshService(tx, organizationId, now);
  return reload(tx, organizationId);
}

/**
 * Recopie un abonnement de Stripe ; la fiche est déjà verrouillée et le résumé reste à recalculer (`summarize`).
 * L'abonnement doit appartenir à une société de ce compte : un abonnement étranger ou introuvable n'écrit rien.
 */
async function syncLine(tx: Tx, row: BillingAccount, subscriptionId: string, now: Date): Promise<boolean> {
  const organizationId = row.organizationId;
  let sub = await readOne(subscriptionId);
  if (!sub || sub.metadata?.organization_id !== organizationId) return false;
  const payer = (await payersOf(tx, organizationId)).find((p) => p.stripeCustomerId === sub!.customer);
  const { establishmentId } = readSubscription(sub);
  if (!payer || !z.string().uuid().safeParse(establishmentId).success) return false;
  if (isLive(sub.status)) {
    const twin = (await linesOf(tx, organizationId)).find(
      (l) => l.establishmentId === establishmentId && l.stripeSubscriptionId !== sub!.id && isLive(l.status),
    );
    const current = twin ? await readOne(twin.stripeSubscriptionId) : null;
    if (current && isLive(current.status)) {
      // Deux abonnements ouverts pour un seul établissement : le membre ne doit payer qu'une fois.
      await stopSubscription(sub.id);
      await raiseAlert(
        tx,
        organizationId,
        `Deux abonnements ouverts en même temps pour un établissement : le second (${sub.id}) a été arrêté. Vérifiez dans Stripe s'il faut le rembourser.`,
      );
      sub = (await readOne(sub.id)) ?? { ...sub, status: "canceled" };
    } else if (twin && current)
      await tx.update(L).set({ status: current.status }).where(eq(L.stripeSubscriptionId, current.id));
  }
  const s = readSubscription(sub);
  const live = isLive(sub.status);
  const values = {
    payerId: payer.id,
    establishmentId,
    status: sub.status,
    packs: s.packs,
    paidPacks: live ? s.paid : null,
    chosenAt: new Date(s.chosenAt * 1000),
    unitCents: s.item?.price.unit_amount ?? null,
    discounted: !!sub.discounts?.length,
    currentPeriodEnd: date(s.item?.current_period_end),
    cancelAt: live ? date(sub.cancel_at ?? (sub.cancel_at_period_end ? s.item?.current_period_end : null)) : null,
    resigned: s.resigned,
    paused: !!sub.pause_collection,
    updatedAt: now,
  };
  await tx
    .insert(L)
    .values({ stripeSubscriptionId: sub.id, organizationId, ...values })
    .onConflictDoUpdate({ target: L.stripeSubscriptionId, set: values });
  return true;
}

/** Relit ces abonnements, puis le résumé du compte. */
export async function syncLocked(
  tx: Tx,
  row: BillingAccount,
  subscriptionIds: string[],
  now = new Date(),
): Promise<boolean> {
  let any = false;
  for (const id of subscriptionIds) any = (await syncLine(tx, row, id, now)) || any;
  if (any) await summarize(tx, row.organizationId, now);
  return any;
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

/**
 * Page de paiement déjà ouverte par une société : terminée, son moyen de paiement est enregistré et ses établissements sont
 * abonnés avec les modules choisis ; encore ouverte, elle est fermée si `close`.
 */
export async function settleSession(
  tx: Tx,
  row: BillingAccount,
  payer: Payer,
  close: boolean,
  now = new Date(),
): Promise<boolean> {
  const id = payer.checkoutSessionId;
  if (!id) return false;
  const read = async (): Promise<Session | null> => {
    try {
      return await stripeRequest<Session>("GET", `/checkout/sessions/${id}`, {
        expand: ["setup_intent.payment_method"],
      });
    } catch (e) {
      if (e instanceof StripeError && e.status === 404) return null;
      throw e;
    }
  };
  let s = await read();
  if (s?.status === "open") {
    if (!close) return false;
    try {
      await stripeRequest("POST", `/checkout/sessions/${id}/expire`);
      s = null;
    } catch (e) {
      // Terminée à l'instant : Stripe refuse de la fermer, elle est reprise ci-dessous.
      if (!(e instanceof StripeError) || e.status !== 400) throw e;
      s = await read();
      if (s?.status === "open") throw e;
    }
  }
  const method = s?.setup_intent?.payment_method;
  const mine = s?.status === "complete" && s.client_reference_id === row.organizationId;
  const packs = packList(s?.metadata?.packs);
  if (mine && method && packs.length) {
    await saveMethod(tx, payer, method);
    const chosenAt = Number(s?.metadata?.choisi_le) || seconds(now);
    await coverPlaces(tx, row, await currentChoice(tx, row.organizationId, { packs, chosenAt }), { auto: false }, now);
    await summarize(tx, row.organizationId, now);
  }
  await tx.update(P).set({ checkoutSessionId: null }).where(eq(P.id, payer.id));
  return !!mine && !!method;
}

/** Modules du compte s'il est déjà abonné (un établissement ajouté prend les mêmes), sinon ceux qui viennent d'être choisis. */
export async function currentChoice(tx: Tx, organizationId: string, fallback: { packs: PackCode[]; chosenAt: number }) {
  const last = (await linesOf(tx, organizationId))
    .filter((l) => isLive(l.status))
    .sort((a, b) => b.chosenAt.getTime() - a.chosenAt.getTime())[0];
  return last
    ? { packs: PACK_CODES.filter((c) => last.packs.includes(c)), chosenAt: seconds(last.chosenAt) }
    : fallback;
}

/** Relit un abonnement hors de toute session (événement de Stripe) : le compte vient de l'abonnement et est vérifié. */
export async function syncSubscription(id: string, dbx: DB = defaultDb, now = new Date()): Promise<boolean> {
  const sub = await readOne(id);
  const organizationId = sub?.metadata?.organization_id;
  if (!sub || !z.string().uuid().safeParse(organizationId).success) return false;
  return withoutTenant(
    async () => (await withAccount(organizationId!, dbx, (tx, row) => syncLocked(tx, row, [sub.id], now))) ?? false,
  );
}

/** Événement sur une société (page de paiement terminée, carte ou IBAN changé) : son état est relu chez Stripe. */
async function syncPayer(where: { session: string } | { customer: string }, dbx: DB): Promise<boolean> {
  return withoutTenant(async () => {
    const [found] = await dbx
      .select({ id: P.id, organizationId: P.organizationId })
      .from(P)
      .where("session" in where ? eq(P.checkoutSessionId, where.session) : eq(P.stripeCustomerId, where.customer));
    if (!found) return false;
    const done = await withAccount(found.organizationId, dbx, async (tx, row) => {
      const [payer] = await tx.select().from(P).where(eq(P.id, found.id));
      if (!payer) return false;
      if ("session" in where) return settleSession(tx, row, payer, false);
      await refreshMethod(tx, payer);
      return true;
    });
    return done ?? false;
  });
}

/**
 * Vérification quotidienne d'un compte : paiement dont l'événement s'est perdu, double abonnement, ligne facturée
 * différente des modules choisis (coupure réseau au milieu d'un changement), TVA manquante. Tout est remis d'aplomb sans
 * jamais facturer : les corrections valent pour le prochain mois.
 */
export async function reconcile(tx: Tx, account: BillingAccount, now: Date): Promise<void> {
  const organizationId = account.organizationId;
  const payers = await payersOf(tx, organizationId);
  const open: Subscription[] = [];
  for (const p of payers) {
    await settleSession(tx, account, p, false, now);
    await refreshMethod(tx, p);
    open.push(
      ...(await openSubscriptions(p.stripeCustomerId)).filter((s) => s.metadata?.organization_id === organizationId),
    );
  }
  if (payers.length) {
    const known = (await linesOf(tx, organizationId))
      .filter((l) => !["canceled", "incomplete_expired"].includes(l.status))
      .map((l) => l.stripeSubscriptionId);
    for (const id of new Set([...known, ...open.map((s) => s.id)])) await syncLine(tx, account, id, now);
    await summarize(tx, organizationId, now);
    for (const p of payers) await refreshIdentity(tx, p);
    for (const p of payers)
      for (const i of await stuckDrafts(p.stripeCustomerId, now))
        await raiseAlert(
          tx,
          organizationId,
          `Une facture n'a pas pu partir (${i.id}) : elle est restée en brouillon dans Stripe, donc rien n'a été débité. Ouvrez-la dans Stripe pour la corriger et l'envoyer.`,
        );
    // SIREN ou restaurant ajouté depuis l'inscription : il compte aussi pour « une seule période gratuite ».
    await rememberTrial(tx, organizationId, account.freeUntil);
    const places = await placesOf(tx, organizationId);
    for (const s of open)
      if (isLive(s.status))
        await repair(
          s,
          places.find((p) => p.id === s.metadata?.establishment_id),
        );
  }
  await tx.update(B).set({ checkedAt: now }).where(eq(B.organizationId, organizationId));
}

/** Nom ou SIRET changé dans ALTAIR : les prochaines factures le reprennent. */
function staleIdentity(sub: Subscription, place: Place): boolean {
  const { description, invoice_settings } = identity(place);
  const now = sub.invoice_settings?.custom_fields ?? [];
  const same = (f: { name: string; value: string }, i: number) => now[i]?.name === f.name && now[i]?.value === f.value;
  return (
    sub.description !== description ||
    (sub.invoice_settings?.footer ?? "") !== invoice_settings.footer ||
    now.length !== invoice_settings.custom_fields.length ||
    !invoice_settings.custom_fields.every(same)
  );
}

async function repair(sub: Subscription, place: Place | undefined) {
  if (place && staleIdentity(sub, place)) await stripeRequest("POST", `/subscriptions/${sub.id}`, identity(place));
  const { item, packs } = readSubscription(sub);
  if (!item || !packs.length) return;
  const q = quote(packs, 1);
  const formula = item.price.metadata?.altair;
  // Un tarif posé à la main dans Stripe (sans marque ALTAIR) est laissé tel quel.
  const wrongLine = !!formula && (formula !== formulaFor(packs) || item.quantity !== q.quantity);
  const noTax = !sub.default_tax_rates?.length;
  if (!wrongLine && !noTax) return;
  await stripeRequest("POST", `/subscriptions/${sub.id}`, {
    proration_behavior: "none",
    ...(wrongLine ? { items: [{ id: item.id, ...(await price(packs)) }] } : {}),
    ...(noTax ? { default_tax_rates: [await ensureTaxRate()] } : {}),
  });
}

/**
 * Remise de groupe automatique : posée sur chaque abonnement dès deux établissements facturés au prochain mois, retirée
 * quand il n'en reste qu'un. Elle vaut pour la prochaine facture ; rien n'est débité ni remboursé.
 */
export async function alignDiscounts(tx: Tx, row: BillingAccount, now: Date): Promise<void> {
  const renewing = (await linesOf(tx, row.organizationId)).filter((l) => isLive(l.status) && !l.cancelAt);
  const group = groupEligible(renewing.length);
  for (const l of renewing.filter((x) => x.discounted !== group)) {
    await stripeRequest("POST", `/subscriptions/${l.stripeSubscriptionId}`, {
      discounts: group ? [{ coupon: await ensureGroupCoupon() }] : "",
      proration_behavior: "none",
    });
    await syncLine(tx, row, l.stripeSubscriptionId, now);
  }
}

/* ----------------------------------------------------- Événements ----------------------------------------------------- */

type StripeEvent = {
  type?: string;
  data?: {
    object?: {
      id?: string;
      parent?: { subscription_details?: { subscription?: string | null } | null } | null;
    };
  };
};
export const INVOICE_EVENTS = [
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
  if (type === "checkout.session.completed")
    return o?.id && isSessionId(o.id) ? syncPayer({ session: o.id }, dbx) : false;
  if (type === "customer.updated") return o?.id ? syncPayer({ customer: o.id }, dbx) : false;
  const id = type.startsWith("customer.subscription.")
    ? o?.id
    : INVOICE_EVENTS.includes(type)
      ? o?.parent?.subscription_details?.subscription
      : null;
  return id ? syncSubscription(id, dbx) : false;
}

type Dispute = {
  id: string;
  status: string;
  created: number;
  charge: { customer: string | null; payment_method_details?: { type: string } | null } | null;
};
/** Contestations closes en faveur du vendeur, ou simples demandes d'information : l'argent n'est pas repris. */
const DISPUTE_CLEAR = ["won", "prevented", "warning_needs_response", "warning_under_review", "warning_closed"];

/**
 * Paiement contesté auprès de la banque : l'argent est repris alors que la facture reste « payée » chez Stripe. Le compte
 * garde son accès quatorze jours, puis il est coupé jusqu'au règlement (constaté par le fondateur, ou litige gagné). Un
 * prélèvement SEPA se conteste sans motif pendant huit semaines, puis jusqu'à treize mois s'il n'était pas autorisé.
 */
export async function recordDispute(disputeId: string, dbx: DB = defaultDb): Promise<boolean> {
  if (!/^(dp|du|pdp)_[A-Za-z0-9_]{3,200}$/.test(disputeId)) return false;
  const d = await stripeRequest<Dispute>("GET", `/disputes/${disputeId}`, { expand: ["charge"] });
  const customer = d.charge?.customer;
  if (!customer) return false;
  return withoutTenant(async () => {
    const [found] = await dbx.select({ id: P.organizationId }).from(P).where(eq(P.stripeCustomerId, customer));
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
          // Un prélèvement SEPA contesté ne se défend pas : la décision de la banque est définitive.
          d.charge?.payment_method_details?.type === "sepa_debit"
            ? `Prélèvement SEPA contesté auprès de la banque (${d.id}) : la somme est reprise et la décision est définitive. Appelez le membre ; une fois la somme reçue autrement, cliquez sur « Litige réglé ».`
            : `Paiement par carte contesté auprès de la banque (${d.id}). Répondez dans Stripe avant la date limite ; une fois réglé avec le membre, cliquez sur « Litige réglé ».`,
        );
      }
      await tx.update(B).set({ disputes: next, updatedAt: new Date() }).where(eq(B.organizationId, found.id));
      await refreshService(tx, found.id, new Date());
      await refreshDebts(tx, found.id, new Date());
    });
    return true;
  });
}
