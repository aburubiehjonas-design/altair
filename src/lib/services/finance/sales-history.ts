import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { D } from "@/lib/finance";
import { importedBeforeEnd } from "@/lib/finance/sales-history";
import {
  CashpadSyntheseError,
  type CashpadSynthese,
  type HistoryKind,
  type HistoryRow,
} from "@/lib/imports/cashpad-synthese";

/**
 * Historique mensuel des ventes (v0.657.0) : enregistre les totaux du mois lus dans un export « Synthèse » Cashpad et
 * les relit pour la page Ventes › Historique. Un nouvel import du même mois remplace les chiffres (même mois, type,
 * catégorie, libellé) ; rien n'est jamais écrit dans les ventes (`sales_entries`). Droits : sales.import / sales.view.
 */
export interface HistoryImportResult {
  reports: string[];
  months: number;
  rows: number;
  firstMonth: string;
  lastMonth: string;
  basis: "HT" | "TTC";
}

const CHUNK = 500;

const plus = (a: string | null, b: string | null) =>
  a === null || b === null ? (a ?? b) : new D(a).plus(new D(b)).toFixed();

/**
 * Deux lignes du même mois et du même nom (deux « Menu midi » de la même catégorie, deux terminaux « CB ») s'additionnent :
 * la base n'en garde qu'une par nom et refusait tout le fichier (C19-205). Deux totaux pour un même mois : rien n'est deviné.
 */
export function mergeHistoryRows(rows: readonly HistoryRow[]): HistoryRow[] {
  const out = new Map<string, HistoryRow>();
  for (const raw of rows) {
    const r = { ...raw, category: raw.category.slice(0, 120), label: raw.label.slice(0, 160) };
    const key = JSON.stringify([r.month, r.kind, r.category, r.label]);
    const same = out.get(key);
    if (!same) {
      out.set(key, r);
      continue;
    }
    if (r.kind === "total")
      throw new CashpadSyntheseError(
        `Le mois ${r.month.slice(5, 7)}/${r.month.slice(0, 4)} est présent deux fois dans cet export : exportez-le de nouveau, un établissement à la fois.`,
      );
    out.set(key, {
      ...same,
      quantity: plus(same.quantity, r.quantity),
      amountHt: plus(same.amountHt, r.amountHt),
      vat: plus(same.vat, r.vat),
      amountTtc: plus(same.amountTtc, r.amountTtc),
    });
  }
  return [...out.values()];
}

export async function importSalesHistory(
  ctx: AccessContext,
  input: { establishmentId: string; fileName: string; data: CashpadSynthese },
  dbx: DB = defaultDb,
): Promise<HistoryImportResult> {
  assertPermission(ctx, "sales.import");
  await requireEstablishment(ctx, input.establishmentId, dbx);
  const rows = mergeHistoryRows(input.data.rows);
  const months = [...new Set(rows.map((r) => r.month))].sort();
  await dbx.transaction(async (tx) => {
    for (let i = 0; i < rows.length; i += CHUNK) {
      const values = rows.slice(i, i + CHUNK).map((r) => ({
        organizationId: ctx.organizationId,
        establishmentId: input.establishmentId,
        month: r.month,
        kind: r.kind,
        category: r.category,
        label: r.label,
        quantity: r.quantity,
        amountHt: r.amountHt,
        vat: r.vat,
        amountTtc: r.amountTtc,
        tickets: r.tickets,
        covers: r.covers,
        fileName: input.fileName.slice(0, 200),
        importedBy: ctx.userId,
      }));
      await tx
        .insert(schema.salesMonthHistory)
        .values(values)
        .onConflictDoUpdate({
          target: [
            schema.salesMonthHistory.establishmentId,
            schema.salesMonthHistory.month,
            schema.salesMonthHistory.kind,
            schema.salesMonthHistory.category,
            schema.salesMonthHistory.label,
          ],
          set: {
            quantity: sql`excluded.quantity`,
            amountHt: sql`excluded.amount_ht`,
            vat: sql`excluded.vat`,
            amountTtc: sql`excluded.amount_ttc`,
            tickets: sql`excluded.tickets`,
            covers: sql`excluded.covers`,
            fileName: sql`excluded.file_name`,
            importedBy: sql`excluded.imported_by`,
            importedAt: sql`now()`,
          },
        });
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "sales_history.import",
      entityType: "establishment",
      entityId: input.establishmentId,
      after: {
        fileName: input.fileName,
        reports: input.data.reports,
        basis: input.data.basis,
        months: months.length,
        rows: rows.length,
        from: months[0],
        to: months.at(-1),
      },
    });
  });
  return {
    reports: input.data.reports,
    months: months.length,
    rows: rows.length,
    firstMonth: months[0]!,
    lastMonth: months.at(-1)!,
    basis: input.data.basis,
  };
}

export type StoredHistoryRow = HistoryRow & { fileName: string; importedAt: Date };

/** Lignes d'historique d'un établissement, éventuellement d'un seul type, du plus ancien au plus récent. */
export async function getSalesHistory(
  ctx: AccessContext,
  establishmentId: string,
  opts: { kinds?: HistoryKind[] } = {},
  dbx: DB = defaultDb,
): Promise<StoredHistoryRow[]> {
  assertPermission(ctx, "sales.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const t = schema.salesMonthHistory;
  const rows = await dbx
    .select()
    .from(t)
    .where(
      and(
        eq(t.organizationId, ctx.organizationId),
        eq(t.establishmentId, establishmentId),
        opts.kinds?.length ? inArray(t.kind, opts.kinds) : undefined,
      ),
    )
    .orderBy(asc(t.month), asc(t.kind), asc(t.category), asc(t.label));
  return rows.map((r) => ({
    month: r.month,
    kind: r.kind as HistoryKind,
    category: r.category,
    label: r.label,
    quantity: r.quantity,
    amountHt: r.amountHt,
    vat: r.vat,
    amountTtc: r.amountTtc,
    tickets: r.tickets,
    covers: r.covers,
    fileName: r.fileName,
    importedAt: r.importedAt,
  }));
}

/**
 * Totaux mensuels importés pour des mois donnés (CA HT et couverts), à l'usage des services qui ont déjà vérifié leurs
 * droits et l'établissement (budget calculé depuis l'historique). Seul un export en HT donne un CA HT : un export en
 * TTC n'est pas converti (la TVA du mois n'est pas toujours connue).
 */
export async function historyTotalsFor(
  ctx: AccessContext,
  establishmentId: string,
  months: string[],
  dbx: DB = defaultDb,
): Promise<Map<string, { revenueHt: string | null; covers: number | null }>> {
  if (!months.length) return new Map();
  const t = schema.salesMonthHistory;
  const rows = await dbx
    .select({ month: t.month, amountHt: t.amountHt, covers: t.covers, importedAt: t.importedAt })
    .from(t)
    .where(
      and(
        eq(t.organizationId, ctx.organizationId),
        eq(t.establishmentId, establishmentId),
        eq(t.kind, "total"),
        inArray(t.month, months),
      ),
    );
  // Mois importé avant sa fin : son total s'arrête en route, jamais une base de budget (C19-206).
  return new Map(
    rows.filter((r) => !importedBeforeEnd(r)).map((r) => [r.month, { revenueHt: r.amountHt, covers: r.covers }]),
  );
}
