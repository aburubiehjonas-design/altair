/**
 * Factures des abonnements : numérotation sans trou, émission du mois suivant, avoir. Une facture émise ne change plus
 * jamais ; seul son paiement avance. Le PDF est refait à la demande depuis ce qui est enregistré : mêmes montants, même texte.
 */
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import {
  addDays,
  collectDay,
  invoiceHorizon,
  monthEnd,
  monthFr,
  dayFr,
  parisDay,
  parisMidnight,
} from "@/lib/billing/calendar";
import { GROUP_DISCOUNT_PERCENT, groupEligible, periodParts, periodQuote, quoteCents } from "@/lib/billing/pricing";
import { writeAudit } from "@/lib/services/core/audit";
import type { InvoiceLine, InvoiceParty } from "@/lib/db/schema/abonnement";
import { coversDay, liveSubscriptions, raiseAlert, refreshAccess, type Subscription, type Tx } from "./accounts";
import { noteDebt } from "./trials";

const I = schema.billingInvoices;
const M = schema.billingMandates;
const S = schema.billingSubscriptions;
export type Invoice = typeof I.$inferSelect;
export type Mandate = typeof M.$inferSelect;

/** Au second refus de suite, la société règle ses factures par virement, jusqu'à un nouvel IBAN. */
export const MAX_REFUSALS = 2;
export const byTransferOnly = (m: Pick<Mandate, "refusals">) => m.refusals >= MAX_REFUSALS;

/** Mandat en cours d'une société. */
export async function activeMandate(dbx: DB | Tx, organizationId: string, companyId: string): Promise<Mandate | null> {
  const [m] = await dbx
    .select()
    .from(M)
    .where(and(eq(M.organizationId, organizationId), eq(M.companyId, companyId), isNull(M.endedAt)));
  return m ?? null;
}
export const activeMandates = (dbx: DB | Tx, organizationId: string): Promise<Mandate[]> =>
  dbx
    .select()
    .from(M)
    .where(and(eq(M.organizationId, organizationId), isNull(M.endedAt)))
    .orderBy(asc(M.signedAt));

export const invoicesOf = (dbx: DB | Tx, organizationId: string, max = 60): Promise<Invoice[]> =>
  dbx
    .select()
    .from(I)
    .where(eq(I.organizationId, organizationId))
    .orderBy(desc(I.createdAt), desc(I.number))
    .limit(max);

/** Numéro suivant : la ligne de l'année reste verrouillée jusqu'à la fin de la transaction, donc ni trou ni doublon. */
async function nextNumber(tx: Tx, issuedOn: string): Promise<string> {
  const year = Number(issuedOn.slice(0, 4));
  const C = schema.billingCounters;
  const [r] = await tx
    .insert(C)
    .values({ year, last: 1 })
    .onConflictDoUpdate({ target: C.year, set: { last: sql`${C.last} + 1` } })
    .returning({ last: C.last });
  return `ALT-${year}-${String(r!.last).padStart(4, "0")}`;
}

/**
 * Acheteur tel qu'il est écrit sur la facture : la société du mandat, au jour de l'émission. Renommée depuis la signature
 * (même SIREN), elle est facturée sous son nom actuel (C07-114).
 */
async function buyerOf(tx: Tx, m: Mandate): Promise<InvoiceParty> {
  const [c] = await tx
    .select({
      vatNumber: schema.companies.vatNumber,
      siren: schema.companies.siren,
      legalName: schema.companies.legalName,
    })
    .from(schema.companies)
    .where(eq(schema.companies.id, m.companyId));
  return {
    name: c && c.siren === m.siren ? c.legalName : m.debtorName,
    siren: m.siren,
    vatNumber: c?.vatNumber ?? null,
    address: m.address,
    postalCode: m.postalCode,
    city: m.city,
    email: m.email,
  };
}

function linesFor(place: string, from: string, to: string, priceCents: number, group: boolean): InvoiceLine[] {
  const lines = periodParts(from, to, priceCents).map((p) => ({
    label: `Abonnement ALTAIR, tous les modules, ${place}, ${p.whole ? monthFr(p.from) : `du ${dayFr(p.from)} au ${dayFr(p.to)}`}`,
    cents: Number(p.amount.toMinor()),
  }));
  const discount = Number(periodQuote(from, to, group, priceCents).discount.toMinor());
  return discount ? [...lines, { label: `Remise de groupe, −${GROUP_DISCOUNT_PERCENT} %`, cents: -discount }] : lines;
}

/** Émet la facture d'une période, et avance d'autant l'abonnement. La fiche du compte doit être verrouillée. */
export async function issueInvoice(
  tx: Tx,
  s: Subscription,
  m: Mandate,
  period: { from: string; to: string; by: "prelevement" | "virement"; group: boolean; graceDays?: number },
  now: Date,
): Promise<Invoice> {
  const issuedOn = parisDay(now);
  const transfer = period.by === "virement";
  const q = quoteCents(periodQuote(period.from, period.to, period.group, s.priceCents));
  const starts = parisMidnight(addDays(period.from, period.graceDays ?? 0));
  const [row] = await tx
    .insert(I)
    .values({
      organizationId: s.organizationId,
      accountRef: s.organizationId,
      subscriptionId: s.id,
      mandateId: m.id,
      number: await nextNumber(tx, issuedOn),
      place: s.place,
      buyer: await buyerOf(tx, m),
      lines: linesFor(s.place, period.from, period.to, s.priceCents, period.group),
      issuedOn,
      dueOn: transfer
        ? period.from > issuedOn
          ? addDays(period.from, -1)
          : issuedOn
        : collectDay(issuedOn, period.from),
      periodStart: period.from,
      periodEnd: period.to,
      htCents: q.ht,
      vatCents: q.vat,
      ttcCents: q.ttc,
      status: transfer ? "a-regler" : "a-prelever",
      blocksFrom: transfer ? (starts > now ? starts : now) : null,
      einvoiceNextAt: now,
    })
    .returning();
  await tx.update(S).set({ invoicedUntil: period.to }).where(eq(S.id, s.id));
  await writeAudit(tx, {
    organizationId: s.organizationId,
    userId: null,
    action: "billing.invoice",
    entityType: "billing_invoice",
    entityId: row!.id,
    after: { number: row!.number, ttcCents: q.ttc, from: period.from, to: period.to, by: period.by },
  });
  return row!;
}

/**
 * Factures à émettre aujourd'hui pour ce compte : le mois suivant à partir du 10, et tout mois sauté par une panne. Un mois
 * a sa facture, une seule fois ; rien après la date d'arrêt.
 */
export async function issueDue(tx: Tx, organizationId: string, now: Date): Promise<Invoice[]> {
  const today = parisDay(now);
  const horizon = invoiceHorizon(today);
  const live = await liveSubscriptions(tx, organizationId, now);
  const out: Invoice[] = [];
  for (const s of live) {
    const m = await activeMandate(tx, organizationId, s.companyId);
    if (!m) {
      await raiseAlert(
        tx,
        organizationId,
        `${s.place} est abonné sans mandat de prélèvement : aucune facture ne part.`,
      );
      continue;
    }
    let current = s;
    for (;;) {
      const from = current.invoicedUntil ? addDays(current.invoicedUntil, 1) : current.startsOn;
      const to = monthEnd(from);
      if (to > horizon || (current.endsOn && from > current.endsOn)) break;
      const group = groupEligible(live.filter(coversDay(from)).length);
      const by = byTransferOnly(m) ? ("virement" as const) : ("prelevement" as const);
      out.push(await issueInvoice(tx, current, m, { from, to, by, group }, now));
      current = { ...current, invoicedUntil: to };
    }
  }
  return out;
}

/** Après tout changement de paiement : dette notée sur l'entreprise, accès fermé ou rouvert. */
export async function settleAccess(tx: Tx, accountRef: string, now: Date) {
  const [owed] = await tx
    .select({ id: I.id })
    .from(I)
    .where(and(eq(I.accountRef, accountRef), eq(I.status, "a-regler")))
    .limit(1);
  const [a] = await tx
    .select({ freeUntil: schema.billingAccounts.freeUntil })
    .from(schema.billingAccounts)
    .where(eq(schema.billingAccounts.organizationId, accountRef));
  await noteDebt(tx, accountRef, a?.freeUntil ?? null, !!owed, now);
  return refreshAccess(tx, accountRef, now);
}

/** Avoir du montant entier : la facture est annulée, jamais effacée. */
export async function creditInvoice(tx: Tx, i: Invoice, now: Date): Promise<Invoice> {
  const issuedOn = parisDay(now);
  const [row] = await tx
    .insert(I)
    .values({
      organizationId: i.organizationId,
      accountRef: i.accountRef,
      subscriptionId: i.subscriptionId,
      mandateId: i.mandateId,
      number: await nextNumber(tx, issuedOn),
      kind: "avoir",
      cancelsId: i.id,
      place: i.place,
      buyer: i.buyer,
      lines: [
        { label: `Annulation de la facture ${i.number} du ${dayFr(i.issuedOn)}`, cents: 0 },
        ...i.lines.map((l) => ({ label: l.label, cents: -l.cents })),
      ],
      issuedOn,
      dueOn: issuedOn,
      periodStart: i.periodStart,
      periodEnd: i.periodEnd,
      htCents: -i.htCents,
      vatCents: -i.vatCents,
      ttcCents: -i.ttcCents,
      status: "payee",
    })
    .returning();
  await tx.update(I).set({ status: "annulee", blocksFrom: null, einvoiceNextAt: null }).where(eq(I.id, i.id));
  return row!;
}

/** Ce que le compte doit régler par virement, le plus ancien d'abord. */
export const owedBy = (dbx: DB | Tx, organizationId: string): Promise<Invoice[]> =>
  dbx
    .select()
    .from(I)
    .where(and(eq(I.organizationId, organizationId), inArray(I.status, ["a-regler"])))
    .orderBy(asc(I.periodStart), asc(I.number));
