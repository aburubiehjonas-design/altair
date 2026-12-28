/** Fiche d'abonnement d'un compte : lecture de son état, verrou, restaurants à abonner, fermeture et réouverture de l'accès. */
import { offerShown } from "@/lib/billing/switch";
import { reprendreAvisPaiement } from "@/lib/services/purchasing/avis-paiement-reprise";
import { and, asc, eq, gte, isNull, or, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { DomainError } from "@/lib/errors";
import { dayFr, parisDay } from "@/lib/billing/calendar";
import { MARK, billingState, missingStart, type BillingFacts, type BillingState } from "@/lib/billing/state";

export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
const B = schema.billingAccounts;
const S = schema.billingSubscriptions;
const I = schema.billingInvoices;
export type BillingAccount = typeof B.$inferSelect;
export type Subscription = typeof S.$inferSelect;

export class BillingError extends DomainError {}

/** Abonnement encore en cours ce jour-là. */
export const liveOn = (today: string) => and(isNull(S.endedAt), or(isNull(S.endsOn), gte(S.endsOn, today)));

export const liveSubscriptions = (dbx: DB | Tx, organizationId: string, now: Date): Promise<Subscription[]> =>
  dbx
    .select()
    .from(S)
    .where(and(eq(S.organizationId, organizationId), liveOn(parisDay(now))))
    .orderBy(asc(S.createdAt), asc(S.id));

/**
 * Direction transférée d'un compte abonné (C14-267) : le mandat signé reste celui de l'ancienne direction, et son compte
 * bancaire continue d'être prélevé. Phrases à ajouter à l'avis ; vide sans abonnement en cours.
 */
export async function debitStaysNote(dbx: DB | Tx, organizationId: string, now = new Date()): Promise<string> {
  const M = schema.billingMandates;
  if (!(await liveSubscriptions(dbx, organizationId, now)).length) return "";
  const mandates = await dbx
    .select({ name: M.debtorName, last4: M.ibanLast4 })
    .from(M)
    .where(and(eq(M.organizationId, organizationId), isNull(M.endedAt)))
    .orderBy(asc(M.signedAt));
  if (!mandates.length) return "";
  const from = mandates.map((m) => `${m.name}, IBAN ···· ${m.last4}`).join(" ; ");
  return ` L'abonnement ALTAIR reste prélevé sur le même compte bancaire (${from}) : le nouveau propriétaire le change dans Administration › Abonnement. Si la société change aussi, prévenez l'équipe ALTAIR.`;
}

/** Ces abonnements couvrent encore ce jour : un restaurant dont l'arrêt est prévu avant ne compte plus pour la remise. */
export const coversDay = (day: string) => (s: Pick<Subscription, "endsOn">) => !s.endsOn || s.endsOn >= day;

export type Place = {
  id: string;
  name: string;
  companyId: string;
  company: string;
  siren: string | null;
  vatNumber: string | null;
  address: string | null;
  postalCode: string | null;
  city: string | null;
};
/** Restaurants du compte, avec la société qui paie. */
export async function placesOf(dbx: DB | Tx, organizationId: string): Promise<Place[]> {
  const E = schema.establishments,
    C = schema.companies;
  const rows = await dbx
    .select({
      id: E.id,
      name: E.name,
      companyId: C.id,
      company: C.legalName,
      siren: C.siren,
      vatNumber: C.vatNumber,
      address: E.addressLine,
      postalCode: E.postalCode,
      city: E.city,
    })
    .from(E)
    .innerJoin(C, eq(C.id, E.companyId))
    .where(eq(E.organizationId, organizationId))
    .orderBy(asc(E.createdAt), asc(E.id));
  return rows;
}
export const uncovered = (places: Place[], live: Pick<Subscription, "establishmentId">[]): Place[] =>
  places.filter((p) => !live.some((s) => s.establishmentId === p.id));

/** L'éditeur a enregistré son identifiant créancier et son IBAN : les abonnements sont ouverts. */
export async function billingOpen(dbx: DB | Tx = defaultDb): Promise<boolean> {
  if (!offerShown()) return false;
  return withoutTenant(async () => {
    const [r] = await dbx.select({ id: schema.billingSettings.id }).from(schema.billingSettings).limit(1);
    return !!r;
  });
}

/** Tout ce qui décide de l'accès, lu en une requête (faite à chaque page). */
async function factsOf(dbx: DB | Tx, organizationId: string, now: Date) {
  const today = parisDay(now);
  const [row] = await dbx
    .select({
      a: B,
      live: sql<number>`(SELECT count(*)::int FROM ${S} WHERE ${S.organizationId} = ${organizationId} AND ${S.endedAt} IS NULL AND (${S.endsOn} IS NULL OR ${S.endsOn} >= ${today}))`,
      all: sql<number>`(SELECT count(*)::int FROM ${S} WHERE ${S.organizationId} = ${organizationId})`,
      blocksFrom: sql<
        string | null
      >`(SELECT min(${I.blocksFrom}) FROM ${I} WHERE ${I.organizationId} = ${organizationId} AND ${I.status} = 'a-regler')`,
    })
    .from(B)
    .where(eq(B.organizationId, organizationId));
  if (!row) return null;
  const facts: BillingFacts = {
    offer: row.a.offer,
    freeUntil: row.a.freeUntil,
    live: row.live,
    ended: row.all - row.live,
    blocksFrom: row.blocksFrom ? new Date(row.blocksFrom) : null,
    missingSince: row.a.missingSince,
    reminders: row.a.reminders,
  };
  return { account: row.a, facts };
}

export async function accountWithState(
  organizationId: string,
  now = new Date(),
  dbx: DB | Tx = defaultDb,
): Promise<{ account: BillingAccount; facts: BillingFacts; state: BillingState } | null> {
  const f = await factsOf(dbx, organizationId, now);
  if (!f) return null;
  const state = billingState(f.facts, now, await billingOpen(dbx));
  return state && { ...f, state };
}

/** Droit d'accès du compte (null : pas concerné par l'offre payante). */
export async function accountBillingState(
  org: { id: string; isDemo: boolean; isTest: boolean },
  now = new Date(),
  dbx: DB = defaultDb,
): Promise<BillingState | null> {
  if (org.isDemo || org.isTest || !offerShown()) return null;
  return (await accountWithState(org.id, now, dbx))?.state ?? null;
}

/** Verrouille la fiche du compte : deux gestes au même instant passent l'un après l'autre. Null : compte sans offre. */
export async function withAccount<T>(
  organizationId: string,
  dbx: DB,
  fn: (tx: Tx, account: BillingAccount) => Promise<T>,
): Promise<T | null> {
  return dbx.transaction(async (tx) => {
    const [row] = await tx.select().from(B).where(eq(B.organizationId, organizationId)).for("no key update");
    return row ? fn(tx, row) : null;
  });
}

/** Anomalie à montrer au fondateur, une seule fois par texte. */
export async function raiseAlert(tx: Tx, organizationId: string, text: string) {
  const [row] = await tx.select({ alert: B.alert }).from(B).where(eq(B.organizationId, organizationId));
  if (!row || row.alert?.includes(text)) return;
  await tx
    .update(B)
    .set({ alert: [row.alert, text].filter(Boolean).join("\n") })
    .where(eq(B.organizationId, organizationId));
}

/**
 * Après tout changement (facture, abonnement, restaurant) : délai d'un restaurant sans abonnement, puis arrêt ou reprise
 * des envois automatiques selon l'accès. À appeler dans la transaction du changement.
 */
export async function refreshAccess(tx: Tx, organizationId: string, now: Date): Promise<BillingState | null> {
  const [account] = await tx.select().from(B).where(eq(B.organizationId, organizationId));
  if (!account) return null;
  const live = await liveSubscriptions(tx, organizationId, now);
  const missing = live.length ? uncovered(await placesOf(tx, organizationId), live).length > 0 : false;
  if (missing && !account.missingSince) {
    const { since, first } = missingStart(account.reminders, now);
    await tx
      .update(B)
      .set({
        missingSince: since,
        ...(first ? { reminders: { ...account.reminders, [MARK.missing]: now.toISOString() } } : {}),
      })
      .where(eq(B.organizationId, organizationId));
  } else if (!missing && account.missingSince)
    await tx.update(B).set({ missingSince: null }).where(eq(B.organizationId, organizationId));

  const state = (await accountWithState(organizationId, now, tx))?.state ?? null;
  const O = schema.organizations;
  const [org] = await tx.select({ stopped: O.serviceStoppedAt }).from(O).where(eq(O.id, organizationId));
  const stopped = state?.kind === "coupe";
  if (org && stopped !== !!org.stopped) {
    await tx
      .update(O)
      .set({ serviceStoppedAt: stopped ? now : null })
      .where(eq(O.id, organizationId));
    if (!stopped) await reprendreAvisPaiement(tx, organizationId);
  }
  return state;
}

/** Pourquoi ces restaurants (tous ceux du compte par défaut) ne se suppriment pas encore ; null : aucun abonnement en cours. */
export async function subscriptionBlock(
  dbx: DB | Tx,
  organizationId: string,
  establishmentIds?: readonly string[],
  now = new Date(),
): Promise<string | null> {
  // Offre masquée : rien n'est facturé et la page Abonnement est fermée, elle ne peut pas être la sortie demandée (C07-196).
  if (!offerShown()) return null;
  const live = (await liveSubscriptions(dbx, organizationId, now)).filter(
    (s) => !establishmentIds || establishmentIds.includes(s.establishmentId),
  );
  if (!live.length) return null;
  const last = live
    .map((s) => s.endsOn ?? s.engagedUntil)
    .sort()
    .at(-1)!;
  return `L'abonnement de ${live.map((s) => s.place).join(", ")} court jusqu'au ${dayFr(last)}. Demandez son arrêt dans Réglages › Abonnement : la suppression sera possible après cette date. Restaurant vendu ou fermé avant : écrivez à l'assistance.`;
}

/** Refuse de supprimer un restaurant, une société ou un compte dont l'abonnement court encore. */
export async function assertNoSubscription(
  dbx: DB | Tx,
  organizationId: string,
  refuse: (message: string) => Error,
  establishmentIds?: readonly string[],
  now = new Date(),
): Promise<void> {
  const why = await subscriptionBlock(dbx, organizationId, establishmentIds, now);
  if (why) throw refuse(why);
}

/**
 * Restaurant supprimé : s'il était le seul sans abonnement, l'accès rouvre tout de suite, sans attendre la passe
 * automatique (C07-115). À appeler une fois la suppression enregistrée ; un échec ici est rattrapé par cette passe.
 */
export async function refreshAfterDeletion(organizationId: string, now = new Date(), dbx: DB = defaultDb) {
  try {
    // Les réglages de l'éditeur sont fermés aux comptes (C13-166).
    await withoutTenant(() => withAccount(organizationId, dbx, (tx) => refreshAccess(tx, organizationId, now)));
  } catch (e) {
    console.error("[abonnement] accès non relu après une suppression", e);
  }
}
