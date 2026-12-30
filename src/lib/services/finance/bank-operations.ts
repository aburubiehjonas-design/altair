/**
 * Banque comme dans Pennylane (lot 3 « Pennylane dans ALTAIR », 17/12/2026) : opérations bancaires lues dans Pennylane,
 * celles à justifier (`attachment_required`), factures candidates pour les justifier, factures déjà reliées
 * (GET /transactions/{id}/matched_invoices, lu en direct). Lecture seule ; les gestes passent par `pennylane-write.ts`.
 */
import { and, count, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { phraseOuMots } from "@/lib/db/contient";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { openPennylaneToken } from "@/lib/pennylane/token";
import { Money, addDays } from "@/lib/finance";
import { isCreditNote } from "@/lib/pennylane/categories";
import { notDueInPennylane, pennylaneList, transactionToJustify, type Fetcher } from "@/lib/pennylane/client";
import { requireEstablishment } from "@/lib/services/core/scope";
import { connection } from "@/lib/services/finance/pennylane-commun";

export const OPERATIONS_PAGE = 50;
/**
 * Même règle que `transactionToJustify` en SQL : justificatif exigé et montant pas encore couvert par une facture
 * (`outstanding_balance` ≠ 0 ; absent ou illisible : à justifier).
 */
const TO_JUSTIFY_SQL = (R: typeof schema.pennylaneRecords) =>
  sql`((${R.raw}->>'attachment_required') = 'true' and coalesce(case when (${R.raw}->>'outstanding_balance') ~ '^-?[0-9]+(\\.[0-9]+)?$' then (${R.raw}->>'outstanding_balance')::numeric end, 1) <> 0)`;
export type OperationFilter = "a_justifier" | "toutes";

export interface OperationRow {
  id: string;
  date: string | null;
  label: string | null;
  amount: string | null;
  categories: string[];
  toJustify: boolean;
}

const toRow = (r: typeof schema.pennylaneRecords.$inferSelect): OperationRow => ({
  id: r.id,
  date: r.date,
  label: r.label,
  amount: r.amount,
  categories: (r.categories ?? []).map((c) => c.label).filter(Boolean),
  toJustify: transactionToJustify(r.raw),
});

/** Opérations Pennylane d'un établissement, les plus récentes d'abord, 50 par page. */
export async function listOperations(
  ctx: AccessContext,
  establishmentId: string,
  opts: { filter: OperationFilter; q?: string; page?: number },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "bank.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const R = schema.pennylaneRecords;
  const q = (opts.q ?? "").trim().slice(0, 60);
  const where = and(
    eq(R.organizationId, ctx.organizationId),
    eq(R.establishmentId, establishmentId),
    eq(R.kind, "transaction"),
    opts.filter === "a_justifier" ? TO_JUSTIFY_SQL(R) : undefined,
    q ? phraseOuMots(R.label, q) : undefined,
  );
  const page = Math.max(1, Math.floor(opts.page ?? 1));
  const [rows, [tot], [todo]] = await Promise.all([
    dbx
      .select()
      .from(R)
      .where(where)
      .orderBy(desc(R.date), desc(R.externalId))
      .limit(OPERATIONS_PAGE)
      .offset((page - 1) * OPERATIONS_PAGE),
    dbx.select({ n: count() }).from(R).where(where),
    dbx
      .select({ n: count() })
      .from(R)
      .where(
        and(
          eq(R.organizationId, ctx.organizationId),
          eq(R.establishmentId, establishmentId),
          eq(R.kind, "transaction"),
          TO_JUSTIFY_SQL(R),
        ),
      ),
  ]);
  return { rows: rows.map(toRow), total: tot?.n ?? 0, toJustify: todo?.n ?? 0, page };
}

export interface InvoiceCandidate {
  id: string;
  kind: "supplier_invoice" | "customer_invoice";
  thirdParty: string | null;
  number: string | null;
  date: string | null;
  amount: string;
  exact: boolean;
  /** Avoir : justifie un remboursement (sens inverse d'une facture). */
  credit: boolean;
}

/** Fiche seule d'une opération, sans interroger Pennylane. */
export async function operationRecord(ctx: AccessContext, recordId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "bank.view");
  if (!/^[0-9a-f-]{36}$/i.test(recordId)) return null;
  const R = schema.pennylaneRecords;
  const [t] = await dbx
    .select()
    .from(R)
    .where(and(eq(R.organizationId, ctx.organizationId), eq(R.id, recordId), eq(R.kind, "transaction")));
  if (!t) return null;
  await requireEstablishment(ctx, t.establishmentId, dbx);
  return t;
}

/** Une opération : fiche, factures déjà reliées (lues en direct) et factures candidates. */
export async function operationDetail(ctx: AccessContext, recordId: string, dbx: DB = defaultDb, fetcher?: Fetcher) {
  const R = schema.pennylaneRecords;
  const t = await operationRecord(ctx, recordId, dbx);
  if (!t) return null;
  const out = t.amount ? Money.of(t.amount).isNegative() : true;
  // Factures déjà reliées, lues en direct chez Pennylane (null si Pennylane ne répond pas).
  let matched: { type: "supplier" | "customer"; id: string; recordId: string | null; label: string }[] | null = null;
  const c = await connection(ctx, t.establishmentId, dbx);
  if (c?.secretEnc && c.status !== "disabled" && /^\d+$/.test(t.externalId)) {
    try {
      const { items } = await pennylaneList(
        openPennylaneToken(c.secretEnc),
        `/transactions/${t.externalId}/matched_invoices`,
        fetcher,
      );
      const refs = items
        .map((o) => ({ type: o.type === "customer" ? ("customer" as const) : ("supplier" as const), id: String(o.id) }))
        .filter((x) => /^\d+$/.test(x.id));
      const local = refs.length
        ? await dbx
            .select({
              id: R.id,
              kind: R.kind,
              externalId: R.externalId,
              thirdParty: R.thirdParty,
              number: R.number,
            })
            .from(R)
            .where(
              and(
                eq(R.organizationId, ctx.organizationId),
                eq(R.establishmentId, t.establishmentId),
                inArray(R.kind, ["supplier_invoice", "customer_invoice"]),
                inArray(
                  R.externalId,
                  refs.map((x) => x.id),
                ),
              ),
            )
        : [];
      matched = refs.map((x) => {
        const l = local.find((r) => r.kind === `${x.type}_invoice` && r.externalId === x.id);
        return {
          ...x,
          recordId: l?.id ?? null,
          label: l ? `${l.thirdParty ?? "Facture"}${l.number ? ` · ${l.number}` : ""}` : `Facture n° ${x.id}`,
        };
      });
    } catch (e) {
      console.error("[banque] factures rapprochées non lues", e);
      matched = null;
    }
  }
  // Une sortie règle une facture fournisseur ou rembourse un avoir client ; une entrée, l'inverse. Un avoir du même montant
  // qu'un achat était proposé pour le justifier, comme une facture annulée dans Pennylane (C19-187).
  // Factures candidates : sens opposé, montant à 2 % près, 90 jours avant à 10 jours après l'opération.
  let candidates: InvoiceCandidate[] = [];
  if (t.amount && t.date) {
    const abs = (m: Money) => (m.isNegative() ? m.negate() : m);
    const due = abs(Money.of(t.amount));
    const from = addDays(t.date, -90),
      to = addDays(t.date, 10);
    const taken = new Set((matched ?? []).map((m) => `${m.type}_invoice:${m.id}`));
    const invs = await dbx
      .select({
        id: R.id,
        kind: R.kind,
        externalId: R.externalId,
        thirdParty: R.thirdParty,
        number: R.number,
        date: R.date,
        amount: R.amount,
        raw: R.raw,
      })
      .from(R)
      .where(
        and(
          eq(R.organizationId, ctx.organizationId),
          eq(R.establishmentId, t.establishmentId),
          inArray(R.kind, ["supplier_invoice", "customer_invoice"]),
          gte(R.date, from),
          lte(R.date, to),
          // Facture déjà rapprochée d'un autre paiement : ne plus la proposer (C19-045).
          sql`(${R.raw}->>'reconciled') is distinct from 'true'`,
        ),
      );
    candidates = invs
      .filter(
        (i) =>
          i.amount && !taken.has(`${i.kind}:${i.externalId}`) && !notDueInPennylane(i.raw as Record<string, unknown>),
      )
      .map((i) => {
        const a = abs(Money.of(i.amount!));
        return { i, a, gap: abs(a.sub(due)), credit: isCreditNote(i.raw as Record<string, unknown>, i.amount!) };
      })
      .filter((x) => ((x.i.kind === "supplier_invoice") !== x.credit) === out)
      .filter((x) => x.gap.compare(due.mul("0.02")) <= 0)
      .sort((x, y) => x.gap.compare(y.gap) || (x.i.date! > y.i.date! ? -1 : 1))
      .slice(0, 5)
      .map((x) => ({
        id: x.i.id,
        kind: x.i.kind as InvoiceCandidate["kind"],
        thirdParty: x.i.thirdParty,
        number: x.i.number,
        date: x.i.date,
        amount: x.a.toFixed(),
        exact: x.gap.isZero(),
        credit: x.credit,
      }));
  }
  return { record: t, row: toRow(t), out, matched, candidates };
}
