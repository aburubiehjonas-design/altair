/** Abonnements vus par le fondateur (Admin ALTAIR) : qui paie, qui doit, et les gestes réservés à la plateforme. */
import { and, count, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { addDays, freeEnd, parisDay, parisMidnight } from "@/lib/billing/calendar";
import { groupEligible, monthQuote, quoteCents } from "@/lib/billing/pricing";
import { MARK, billingState, type BillingState } from "@/lib/billing/state";
import { writeAudit } from "@/lib/services/core/audit";
import { PlatformActionError, assertPlatformAdmin } from "@/lib/services/platform/platform";
import {
  accountWithState,
  billingOpen,
  liveSubscriptions,
  placesOf,
  refreshAccess,
  uncovered,
  withAccount,
  type BillingAccount,
  type Subscription,
  type Tx,
} from "./accounts";
import { founderTodo } from "./billing-run";
import { recentBatches, debitDay, unsentDebits, waitingDebits } from "./collections";
import { einvoiceFailed } from "./einvoices";
import { activeMandates, invoicesOf, type Invoice } from "./invoices";
import { pennylaneToken } from "./settings";

const B = schema.billingAccounts;
const S = schema.billingSubscriptions;
const I = schema.billingInvoices;
const O = schema.organizations;
type Meta = { ip: string | null };

/** Total d'un mois, hors taxes, des abonnements d'un même compte. */
export const monthlyHt = (live: Pick<Subscription, "priceCents">[]) =>
  live.reduce((n, s) => n + quoteCents(monthQuote(groupEligible(live.length), s.priceCents)).ht, 0);

export type MemberRow = {
  id: string;
  name: string;
  state: BillingState;
  live: Subscription[];
  /** Compte suspendu par ALTAIR : ses mois ne sont pas facturés, il ne compte pas dans les totaux (C14-268). */
  suspended: boolean;
  monthlyHt: number;
  owedTtc: number;
  freeUntil: Date;
  alert: string | null;
};

/** Tous les comptes concernés par l'offre : une anomalie à vérifier d'abord, puis ceux qui ont un paiement en retard. */
export async function billingMembers(dbx: DB, now: Date): Promise<MemberRow[]> {
  const today = parisDay(now);
  const accounts = await dbx
    .select({ a: B, name: O.name, suspendedAt: O.suspendedAt })
    .from(B)
    .innerJoin(O, eq(O.id, B.organizationId))
    .where(and(isNull(O.deletedAt), eq(O.isDemo, false), eq(O.isTest, false)));
  const ids = accounts.map((x) => x.a.organizationId);
  if (!ids.length) return [];
  const [subs, owed, open] = await Promise.all([
    dbx.select().from(S).where(inArray(S.organizationId, ids)),
    dbx
      .select()
      .from(I)
      .where(and(inArray(I.organizationId, ids), eq(I.status, "a-regler"))),
    billingOpen(dbx),
  ]);
  const rank: Record<BillingState["kind"], number> = { coupe: 0, impaye: 1, abonne: 2, gratuit: 3 };
  return accounts
    .map(({ a, name, suspendedAt }) => {
      const mine = subs.filter((s) => s.organizationId === a.organizationId);
      const live = mine.filter((s) => !s.endedAt && (!s.endsOn || s.endsOn >= today));
      const due = owed.filter((i) => i.organizationId === a.organizationId);
      const blocks = due.flatMap((i) => (i.blocksFrom ? [i.blocksFrom.getTime()] : []));
      const state = billingState(
        {
          ...a,
          live: live.length,
          ended: mine.length - live.length,
          blocksFrom: blocks.length ? new Date(Math.min(...blocks)) : null,
        },
        now,
        open,
      )!;
      return {
        id: a.organizationId,
        name,
        state,
        live,
        suspended: !!suspendedAt,
        monthlyHt: monthlyHt(live),
        owedTtc: due.reduce((n, i) => n + i.ttcCents, 0),
        freeUntil: a.freeUntil,
        alert: a.alert,
      };
    })
    .sort(
      (x, y) =>
        Number(!!y.alert) - Number(!!x.alert) ||
        rank[x.state.kind] - rank[y.state.kind] ||
        x.name.localeCompare(y.name, "fr"),
    );
}

/** Page Abonnements : membres, choses à faire, total du mois. */
export async function billingOverview(adminUserId: string, now = new Date(), dbx: DB = defaultDb) {
  return withoutTenant(async () => {
    await assertPlatformAdmin(adminUserId, dbx);
    const [members, open, todo, [owed]] = await Promise.all([
      billingMembers(dbx, now),
      billingOpen(dbx),
      founderTodo(dbx, now),
      // Anciens comptes compris, comme la page Impayés (C14-159).
      dbx
        .select({ ttc: sql<number>`coalesce(sum(${I.ttcCents}), 0)::float8` })
        .from(I)
        .where(eq(I.status, "a-regler")),
    ]);
    const billed = members.filter((m) => !m.suspended);
    return {
      open,
      todo,
      members,
      places: billed.reduce((n, m) => n + m.live.length, 0),
      monthlyHt: billed.reduce((n, m) => n + m.monthlyHt, 0),
      owedTtc: owed!.ttc,
    };
  });
}

export type DebitRow = Pick<Invoice, "id" | "number" | "place" | "ttcCents" | "dueOn" | "organizationId"> & {
  debtor: string;
};
const debitRow = (i: Invoice): DebitRow => ({
  id: i.id,
  number: i.number,
  place: i.place,
  ttcCents: i.ttcCents,
  dueOn: debitDay(i),
  debtor: i.buyer.name,
  organizationId: i.organizationId,
});

/** Page Prélèvements : factures à remettre à la banque, et fichiers déjà créés. */
export async function debitsView(adminUserId: string, dbx: DB = defaultDb) {
  return withoutTenant(async () => {
    await assertPlatformAdmin(adminUserId, dbx);
    const [open, waiting, unsent, batches] = await Promise.all([
      billingOpen(dbx),
      waitingDebits(dbx),
      unsentDebits(dbx),
      recentBatches(dbx),
    ]);
    return { open, waiting: waiting.map(debitRow), unsent: unsent.length, batches };
  });
}

/** Page Impayés : virements attendus (comptes supprimés compris) et derniers virements reçus. */
export async function unpaidView(adminUserId: string, dbx: DB = defaultDb) {
  return withoutTenant(async () => {
    await assertPlatformAdmin(adminUserId, dbx);
    const [owed, received] = await Promise.all([
      dbx
        .select()
        .from(I)
        .where(eq(I.status, "a-regler"))
        .orderBy(sql`${I.declaredAt} IS NULL`, I.periodStart, I.number),
      dbx
        .select()
        .from(I)
        .where(and(eq(I.status, "payee"), eq(I.paidBy, "virement"), eq(I.kind, "facture")))
        .orderBy(desc(I.paidAt))
        .limit(20),
    ]);
    return { owed, received };
  });
}

/** Ce que la suppression d'un compte change pour son abonnement ; null : ni abonnement, ni facture en cours. */
export async function billingBeforeDeletion(
  adminUserId: string,
  organizationId: string,
  dbx: DB = defaultDb,
  now = new Date(),
) {
  return withoutTenant(async () => {
    await assertPlatformAdmin(adminUserId, dbx);
    const [live, open] = await Promise.all([
      liveSubscriptions(dbx, organizationId, now),
      dbx
        .select({ n: count(), ttc: sql<number>`coalesce(sum(${I.ttcCents}), 0)::float8` })
        .from(I)
        .where(and(eq(I.organizationId, organizationId), inArray(I.status, ["a-prelever", "en-banque", "a-regler"]))),
    ]);
    const { n, ttc } = open[0]!;
    return live.length || n ? { live: live.length, invoices: n, ttcCents: ttc } : null;
  });
}

/** Fiche d'un membre : abonnements, comptes bancaires, factures ; null si le compte n'a pas d'offre. */
export async function clientBilling(
  adminUserId: string,
  organizationId: string,
  dbx: DB = defaultDb,
  now = new Date(),
) {
  return withoutTenant(async () => {
    await assertPlatformAdmin(adminUserId, dbx);
    const known = await accountWithState(organizationId, now, dbx);
    if (!known) return null;
    const { account, state } = known;
    const [live, mandates, invoices, places, token] = await Promise.all([
      liveSubscriptions(dbx, organizationId, now),
      activeMandates(dbx, organizationId),
      invoicesOf(dbx, organizationId),
      placesOf(dbx, organizationId),
      pennylaneToken(dbx),
    ]);
    const bills = invoices.filter((i) => i.kind === "facture");
    return {
      account,
      state,
      live,
      monthlyHt: monthlyHt(live),
      mandates: mandates.map((m) => ({
        id: m.id,
        name: m.debtorName,
        last4: m.ibanLast4,
        rum: m.rum,
        signedAt: m.signedAt,
      })),
      invoices,
      /** Abonnement refusé à cause d'une dette d'un ancien compte, pas encore autorisé. */
      formerDebt: !!account.reminders[MARK.debt] && !account.reminders[MARK.debtAllowed] && !live.length,
      /** Factures électroniques ; null : pas de clé Pennylane. */
      einvoices: token
        ? {
            sent: bills.filter((i) => i.einvoiceSentAt && !einvoiceFailed(i.einvoiceStatus)).length,
            waiting: bills.filter((i) => !i.einvoiceSentAt && i.status !== "annulee").length,
            refused: bills.filter((i) => einvoiceFailed(i.einvoiceStatus)).length,
          }
        : null,
      missing: live.length ? uncovered(places, live).map((p) => p.name) : [],
    };
  });
}

async function act(
  adminUserId: string,
  organizationId: string,
  action: string,
  meta: Meta,
  dbx: DB,
  now: Date,
  fn: (tx: Tx, a: BillingAccount) => Promise<{ set?: Partial<typeof B.$inferInsert>; after: object }>,
) {
  await withoutTenant(async () => {
    await assertPlatformAdmin(adminUserId, dbx);
    const done = await withAccount(organizationId, dbx, async (tx, a) => {
      const { set, after } = await fn(tx, a);
      await tx
        .update(B)
        .set({ ...set, updatedAt: now })
        .where(eq(B.organizationId, organizationId));
      await refreshAccess(tx, organizationId, now);
      await writeAudit(tx, {
        organizationId,
        userId: adminUserId,
        action,
        entityType: "billing_account",
        entityId: organizationId,
        after,
        ip: meta.ip,
      });
      return true;
    });
    if (!done) throw new PlatformActionError("Ce compte n'a pas encore d'offre.");
  });
}

/** Plus longue période gratuite accordée d'un geste : une faute de frappe sur l'année ne donne pas dix ans. */
export const MAX_FREE_DAYS = 366;

/** Change la fin de la période gratuite (geste commercial, ou entreprise reconnue à tort) : elle va jusqu'à la fin du mois choisi. */
export function setFreeUntil(
  adminUserId: string,
  organizationId: string,
  day: string,
  meta: Meta,
  dbx: DB = defaultDb,
  now = new Date(),
) {
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(Date.parse(day));
  if (!valid || day < parisDay(now) || day > addDays(parisDay(now), MAX_FREE_DAYS))
    throw new PlatformActionError("Choisissez une date à venir, dans un an au plus.");
  const until = freeEnd(parisMidnight(addDays(day, 1)));
  return act(adminUserId, organizationId, "platform.billing_free_until", meta, dbx, now, async (tx, a) => {
    if ((await liveSubscriptions(tx, organizationId, now)).length)
      throw new PlatformActionError("Ce compte est déjà abonné. Pour offrir un mois, annulez sa facture.");
    const { [MARK.reused]: _reused, [MARK.extended]: _extended, ...reminders } = a.reminders;
    return {
      set: { freeUntil: until, reminders: { ...reminders, [MARK.confirmed]: now.toISOString() } },
      after: { freeUntil: until.toISOString() },
    };
  });
}

/** Entreprise reconnue à tort, ou ancienne dette abandonnée : ce compte peut s'abonner. */
export const allowDespiteDebt = (
  adminUserId: string,
  organizationId: string,
  meta: Meta,
  dbx: DB = defaultDb,
  now = new Date(),
) =>
  act(adminUserId, organizationId, "platform.billing_debt_allowed", meta, dbx, now, async (_tx, a) => {
    const { [MARK.debt]: refusedAt, ...reminders } = a.reminders;
    return {
      set: { reminders: { ...reminders, [MARK.debtAllowed]: now.toISOString() }, alert: null },
      after: { refusedAt: refusedAt ?? null },
    };
  });

/** Anomalie vue par le fondateur : elle disparaît de l'Admin. */
export const clearBillingAlert = (
  adminUserId: string,
  organizationId: string,
  meta: Meta,
  dbx: DB = defaultDb,
  now = new Date(),
) =>
  act(adminUserId, organizationId, "platform.billing_alert_seen", meta, dbx, now, async (_tx, a) => ({
    set: { alert: null },
    after: { alert: a.alert },
  }));

/**
 * Arrête un abonnement tout de suite (restaurant vendu, accord avec le membre). Les factures déjà émises restent dues :
 * chacune s'annule à part, par un avoir.
 */
export const stopNow = (
  adminUserId: string,
  organizationId: string,
  subscriptionId: string,
  meta: Meta,
  dbx: DB = defaultDb,
  now = new Date(),
) =>
  act(adminUserId, organizationId, "platform.billing_stopped", meta, dbx, now, async (tx) => {
    const s = (await liveSubscriptions(tx, organizationId, now)).find((x) => x.id === subscriptionId);
    if (!s) throw new PlatformActionError("Cet abonnement est introuvable ou déjà terminé.");
    await tx
      .update(S)
      .set({ endedAt: now, endsOn: parisDay(now) })
      .where(eq(S.id, s.id));
    return { after: { place: s.place, engagedUntil: s.engagedUntil } };
  });

/** Facture ou document signé, pour le fondateur. */
export async function adminInvoice(adminUserId: string, id: string, dbx: DB = defaultDb) {
  return withoutTenant(async () => {
    await assertPlatformAdmin(adminUserId, dbx);
    const [i] = await dbx.select().from(I).where(eq(I.id, id));
    return i ?? null;
  });
}
export async function adminMandate(adminUserId: string, id: string, dbx: DB = defaultDb) {
  return withoutTenant(async () => {
    await assertPlatformAdmin(adminUserId, dbx);
    const M = schema.billingMandates;
    const [m] = await dbx.select().from(M).where(eq(M.id, id));
    return m ?? null;
  });
}
