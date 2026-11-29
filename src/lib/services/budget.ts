/**
 * Budget mensuel : objectifs saisis par la direction, par établissement et par mois (CA HT, couverts, charges HT,
 * food cost, beverage cost, labor cost), comparés au réalisé estimé d'ALTAIR (ventes importées, charges saisies).
 * Un objectif n'est jamais un chiffre réalisé ; le réalisé reste une estimation de gestion (Pennylane fait foi).
 * Mois en cours : l'objectif en montant est ramené au prorata des jours écoulés pour juger « à date ».
 */
import { and, eq, gte, inArray, lte } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { D, toDecimal, type Figure } from "@/lib/finance";
import { monthOf } from "@/lib/reports/period";
import { getOperatingResult } from "./reporting";
import { writeAudit } from "./audit";
import { requireEstablishment } from "./scope";

export class BudgetError extends Error {}

const amount = (label: string) => z.string().trim().optional().nullable()
  .transform((v) => (v ? v.replace(/[\s  €]/g, "").replace(",", ".") : null))
  .refine((v) => v === null || /^\d{1,12}(\.\d{1,2})?$/.test(v), `${label} : montant invalide (ex. 85000 ou 85 000,00)`);
const pct = (label: string) => z.string().trim().optional().nullable()
  .transform((v) => (v ? v.replace(/[\s%]/g, "").replace(",", ".") : null))
  .refine((v) => v === null || (/^\d{1,3}(\.\d{1,2})?$/.test(v) && Number(v) <= 100), `${label} : pourcentage entre 0 et 100`);

export const budgetSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Mois invalide"),
  revenueHt: amount("CA HT"),
  covers: z.string().trim().optional().nullable().transform((v) => (v ? v.replace(/\s/g, "") : null))
    .refine((v) => v === null || /^\d{1,7}$/.test(v), "Couverts : nombre entier").transform((v) => (v === null ? null : Number(v))),
  chargesHt: amount("Charges HT"),
  foodCostPct: pct("Food cost"),
  beverageCostPct: pct("Beverage cost"),
  laborCostPct: pct("Labor cost"),
});
export type BudgetInput = z.input<typeof budgetSchema>;

const FIELDS = ["revenueHt", "covers", "chargesHt", "foodCostPct", "beverageCostPct", "laborCostPct"] as const;
const first = (month: string) => `${month}-01`;

/** Les 12 mois d'une année pour un établissement (null quand aucun objectif n'est saisi). */
export async function budgetYear(ctx: AccessContext, establishmentId: string, year: number, dbx: DB = defaultDb) {
  assertPermission(ctx, "finance.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new BudgetError("Année invalide.");
  const t = schema.monthlyBudgets;
  const rows = await dbx.select().from(t).where(and(eq(t.organizationId, ctx.organizationId), eq(t.establishmentId, establishmentId),
    gte(t.month, `${year}-01-01`), lte(t.month, `${year}-12-01`)));
  return Array.from({ length: 12 }, (_, i) => {
    const month = `${year}-${String(i + 1).padStart(2, "0")}`;
    const r = rows.find((x) => x.month === first(month));
    return { month, budget: r ? { revenueHt: r.revenueHt, covers: r.covers, chargesHt: r.chargesHt, foodCostPct: r.foodCostPct, beverageCostPct: r.beverageCostPct, laborCostPct: r.laborCostPct } : null };
  });
}

/**
 * Enregistre l'objectif d'un mois ; `untilDecember` le recopie sur les mois suivants de la même année.
 * Toutes les cases vides : l'objectif du mois est supprimé.
 */
export async function saveBudget(ctx: AccessContext, input: BudgetInput, opts: { untilDecember?: boolean } = {}, dbx: DB = defaultDb) {
  assertPermission(ctx, "budget.manage");
  const v = budgetSchema.parse(input);
  await requireEstablishment(ctx, v.establishmentId, dbx);
  const values = { revenueHt: v.revenueHt, covers: v.covers, chargesHt: v.chargesHt, foodCostPct: v.foodCostPct, beverageCostPct: v.beverageCostPct, laborCostPct: v.laborCostPct };
  const empty = FIELDS.every((k) => values[k] === null);
  const [y, m] = v.month.split("-").map(Number) as [number, number];
  const months = opts.untilDecember ? Array.from({ length: 13 - m }, (_, i) => `${y}-${String(m + i).padStart(2, "0")}`) : [v.month];
  const t = schema.monthlyBudgets;
  await dbx.transaction(async (tx) => {
    for (const month of months) {
      if (empty) {
        await tx.delete(t).where(and(eq(t.organizationId, ctx.organizationId), eq(t.establishmentId, v.establishmentId), eq(t.month, first(month))));
      } else {
        await tx.insert(t).values({ organizationId: ctx.organizationId, establishmentId: v.establishmentId, month: first(month), ...values, updatedBy: ctx.userId })
          .onConflictDoUpdate({ target: [t.establishmentId, t.month], set: { ...values, updatedBy: ctx.userId, updatedAt: new Date() }, where: eq(t.organizationId, ctx.organizationId) });
      }
    }
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: empty ? "budget.delete" : "budget.save", entityType: "establishment", entityId: v.establishmentId,
      after: { months, ...values } });
  });
  return { months: months.length, deleted: empty };
}

export type BudgetLine = {
  key: (typeof FIELDS)[number];
  label: string;
  unit: "EUR" | "count" | "percent";
  /** Objectif du mois (somme des établissements ; ratios pondérés par le CA HT visé). */
  target: string | null;
  /** Objectif ramené à la date du jour (mois en cours, montants et couverts seulement). */
  targetToDate: string | null;
  actual: Figure;
  /** Réalisé ÷ objectif à date, en % (montants et couverts). */
  attainment: string | null;
  /** Écart en points (ratios) : réalisé − objectif. */
  gapPts: string | null;
  /** true favorable, false défavorable, null sans comparaison possible. */
  favourable: boolean | null;
};

/**
 * Budget du mois contre le réalisé estimé, pour un ou plusieurs établissements.
 * `complete` est faux si au moins un établissement n'a pas d'objectif ce mois-là : le cumul est alors partiel.
 */
export async function budgetVsActual(ctx: AccessContext, establishmentIds: string[], month: string, today: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "finance.view");
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new BudgetError("Mois invalide.");
  const period = monthOf(first(month));
  const t = schema.monthlyBudgets;
  const rows = establishmentIds.length
    ? await dbx.select().from(t).where(and(eq(t.organizationId, ctx.organizationId), inArray(t.establishmentId, establishmentIds), eq(t.month, period.from)))
    : [];
  const daysInMonth = Number(period.to.slice(8, 10));
  const elapsed = today < period.from ? 0 : today > period.to ? daysInMonth : Number(today.slice(8, 10));
  const current = elapsed > 0 && elapsed < daysInMonth;
  // Mois en cours : réalisé sur les jours écoulés, comme l'objectif au prorata ; sinon les charges mensuelles
  // (loyer, salaires) compteraient en entier face à un chiffre d'affaires partiel.
  const r = await getOperatingResult(ctx, establishmentIds, current ? { from: period.from, to: today } : period, dbx);

  // Un objectif manquant sur un établissement rend le cumul incomparable au réalisé de tous : pas d'objectif affiché.
  const complete = rows.length > 0 && rows.length === establishmentIds.length;
  const sum = (k: "revenueHt" | "chargesHt" | "covers") => {
    const vals = rows.map((x) => x[k]);
    if (!complete || vals.some((x) => x === null)) return null;
    return vals.reduce<D>((acc, x) => acc.plus(toDecimal(String(x), k)), new D(0));
  };
  const weighted = (k: "foodCostPct" | "beverageCostPct" | "laborCostPct") => {
    if (!complete || rows.some((x) => x[k] === null)) return null;
    if (rows.length === 1) return toDecimal(rows[0]![k]!, k);
    if (rows.some((x) => x.revenueHt === null)) return null;
    const rev = rows.reduce<D>((a, x) => a.plus(toDecimal(x.revenueHt!, "CA")), new D(0));
    if (rev.isZero()) return null;
    return rows.reduce<D>((a, x) => a.plus(toDecimal(x[k]!, k).times(toDecimal(x.revenueHt!, "CA"))), new D(0)).div(rev);
  };

  const volume = (key: "revenueHt" | "covers" | "chargesHt", label: string, unit: "EUR" | "count", actual: Figure, lowerIsBetter: boolean): BudgetLine => {
    const target = sum(key);
    const toDate = target === null ? null : current ? target.times(elapsed).div(daysInMonth) : target;
    const a = actual.value === null ? null : toDecimal(actual.value, label);
    const attainment = toDate === null || a === null || toDate.isZero() ? null : a.div(toDate).times(100).toDecimalPlaces(1);
    const favourable = attainment === null ? null : lowerIsBetter ? attainment.lte(100) : attainment.gte(100);
    const fmt = (x: D | null) => (x === null ? null : unit === "count" ? x.toDecimalPlaces(0).toFixed(0) : x.toDecimalPlaces(2).toFixed(2));
    return { key, label, unit, target: fmt(target), targetToDate: current ? fmt(toDate) : null, actual, attainment: attainment?.toFixed(1) ?? null, gapPts: null, favourable };
  };
  const ratio = (key: "foodCostPct" | "beverageCostPct" | "laborCostPct", label: string, actual: Figure): BudgetLine => {
    const target = weighted(key);
    const gap = target === null || actual.value === null ? null : toDecimal(actual.value, label).minus(target).toDecimalPlaces(2);
    return { key, label, unit: "percent", target: target?.toDecimalPlaces(2).toFixed(2) ?? null, targetToDate: null, actual, attainment: null, gapPts: gap?.toFixed(2) ?? null, favourable: gap === null ? null : gap.lte(0) };
  };

  const lines: BudgetLine[] = [
    volume("revenueHt", "Chiffre d'affaires HT", "EUR", r.revenueHt, false),
    volume("covers", "Couverts", "count", r.covers, false),
    volume("chargesHt", "Charges d'exploitation HT", "EUR", r.chargesHt, true),
    ratio("foodCostPct", "Food cost", r.foodCostRatio),
    ratio("beverageCostPct", "Beverage cost", r.beverageCostRatio),
    ratio("laborCostPct", "Labor cost", r.laborCostRatio),
  ];
  return { month, period, elapsed, daysInMonth, current, budgeted: rows.length, establishments: establishmentIds.length, complete, lines };
}
