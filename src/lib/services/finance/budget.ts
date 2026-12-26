/**
 * Budget mensuel : objectifs saisis par la direction, par établissement et par mois (CA HT, couverts, charges HT,
 * food cost, beverage cost, labor cost), comparés au réalisé estimé d'ALTAIR (ventes importées, charges saisies).
 * Un objectif n'est jamais un chiffre réalisé ; le réalisé reste une estimation de gestion (Pennylane fait foi).
 * Mois en cours : l'objectif de ventes et de couverts « à date » suit les jours forts et les fermetures, comme Administratif ›
 * Objectif (C19-267) ; celui des charges reste au prorata des jours écoulés, comme le loyer et les abonnements comptés en face.
 */
import { salesHolesNotice, type SalesHole } from "@/lib/home/late-sales";
import { souffleur } from "@/lib/web/souffleur";
import { typedNumber } from "@/lib/format/nombre-saisi";
import { and, eq, gte, inArray, lte, min, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import {
  D,
  dayTarget,
  parseGrowthPct,
  targetsFromBase,
  toDecimal,
  type BudgetBasis,
  type BudgetTargets,
  attainmentPct,
  costOnSide,
  type RevenueSplit,
  yearGoal,
  type Figure,
  type OperatingResult,
  type Period,
} from "@/lib/finance";
import { addDaysIso, monthOf, sameYearsBack } from "@/lib/reports/period";
import {
  getOperatingResult,
  loadOperatingInputs,
  operatingResultFromInputs,
  readyInputs,
} from "@/lib/services/steering/reporting";
import { writeAudit } from "@/lib/services/core/audit";
import { historyTotalsFor } from "@/lib/services/finance/sales-history";
import { requireEstablishment } from "@/lib/services/core/scope";
import { salesArrivals } from "@/lib/services/finance/forecast";
import { goalPace } from "@/lib/services/finance/goal-pace";
import { revenueSplit } from "@/lib/services/team/my-money";
import { DomainError } from "@/lib/errors";
import { comparisonPeriod } from "@/lib/finance/profit";
import { yearCompareMode } from "@/lib/services/team/my-money";
import { goodsHt, purchasesGap, type PurchasesGap } from "@/lib/finance/purchases-check";
import { basePurchasesGap } from "@/lib/services/finance/purchases-short";

export class BudgetError extends DomainError {}

const amount = (label: string) =>
  z
    .string()
    .trim()
    .optional()
    .nullable()
    .transform((v) => (v ? typedNumber(v) : null))
    .refine(
      (v) => v === null || /^\d{1,12}(\.\d{1,2})?$/.test(v),
      `${label} : montant invalide (ex. 85000 ou 85 000,00)`,
    );
const pct = (label: string) =>
  z
    .string()
    .trim()
    .optional()
    .nullable()
    .transform((v) => (v ? typedNumber(v, "%") : null))
    .refine(
      (v) => v === null || (/^\d{1,3}(\.\d{1,2})?$/.test(v) && Number(v) <= 100),
      `${label} : pourcentage entre 0 et 100`,
    );

export const budgetSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  month: z.string().regex(/^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/, "Mois invalide"),
  revenueHt: amount("CA HT"),
  covers: z
    .string()
    .trim()
    .optional()
    .nullable()
    .transform((v) => (v ? v.replace(/\s/g, "") : null))
    .refine((v) => v === null || /^\d{1,7}$/.test(v), "Couverts : nombre entier")
    .transform((v) => (v === null ? null : Number(v))),
  chargesHt: amount("Charges HT"),
  foodCostPct: pct("Coût nourriture"),
  beverageCostPct: pct("Coût boissons"),
  laborCostPct: pct("Coût du personnel"),
});
export type BudgetInput = z.input<typeof budgetSchema>;

const FIELDS = ["revenueHt", "covers", "chargesHt", "foodCostPct", "beverageCostPct", "laborCostPct"] as const;
const first = (month: string) => `${month}-01`;
/** Le montant TTC tapé dans Administratif › Objectif ne survit pas à un autre CA HT : les deux se contrediraient. */
const keptTtc = (revenueHt: string | number | null | undefined) =>
  sql`CASE WHEN ${schema.monthlyBudgets.revenueHt} IS NOT DISTINCT FROM ${revenueHt ?? null}::numeric THEN ${schema.monthlyBudgets.revenueTtc} END`;

/** Les 12 mois d'une année pour un établissement (null quand aucun objectif n'est saisi). */
export async function budgetYear(ctx: AccessContext, establishmentId: string, year: number, dbx: DB = defaultDb) {
  assertPermission(ctx, "finance.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new BudgetError("Année invalide.");
  const t = schema.monthlyBudgets;
  const rows = await dbx
    .select()
    .from(t)
    .where(
      and(
        eq(t.organizationId, ctx.organizationId),
        eq(t.establishmentId, establishmentId),
        gte(t.month, `${year}-01-01`),
        lte(t.month, `${year}-12-01`),
      ),
    );
  return Array.from({ length: 12 }, (_, i) => {
    const month = `${year}-${String(i + 1).padStart(2, "0")}`;
    const r = rows.find((x) => x.month === first(month));
    return {
      month,
      budget: r
        ? {
            revenueHt: r.revenueHt,
            covers: r.covers,
            chargesHt: r.chargesHt,
            foodCostPct: r.foodCostPct,
            beverageCostPct: r.beverageCostPct,
            laborCostPct: r.laborCostPct,
          }
        : null,
    };
  });
}

/**
 * Objectif annuel de chiffre d'affaires HT face au réalisé estimé (FIN-BUDGET-003, C19-013), un ou plusieurs
 * établissements : somme des objectifs mensuels ; un mois manquant laisse le total « Donnée manquante ».
 */
export async function budgetYearGoal(
  ctx: AccessContext,
  establishmentIds: string[],
  year: number,
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "finance.view");
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new BudgetError("Année invalide.");
  const t = schema.monthlyBudgets;
  const rows = establishmentIds.length
    ? await dbx
        .select({ month: t.month, establishmentId: t.establishmentId, revenueHt: t.revenueHt })
        .from(t)
        .where(
          and(
            eq(t.organizationId, ctx.organizationId),
            inArray(t.establishmentId, establishmentIds),
            gte(t.month, `${year}-01-01`),
            lte(t.month, `${year}-12-01`),
          ),
        )
    : [];
  // Jours clos seulement (C19-130), des deux côtés.
  const yesterday = addDaysIso(today, -1);
  const pace =
    yesterday.startsWith(`${year}-`) && rows.some((r) => r.revenueHt !== null)
      ? await goalPace(ctx, establishmentIds, yesterday.slice(0, 7), yesterday, today, dbx)
      : null;
  const goal = yearGoal(rows, establishmentIds, year, yesterday, pace?.shares);
  const from = `${year}-01-01`;
  const end = `${year}-12-31`;
  // Aucun objectif de l'année ou année à venir : rien à comparer, le réalisé n'est pas lu.
  if (!rows.some((r) => r.revenueHt !== null) || yesterday < from)
    return {
      year,
      ...goal,
      any: rows.some((r) => r.revenueHt !== null),
      actual: null,
      attainment: null,
      unknownMonths: [] as string[],
    };
  const period = { from, to: yesterday < end ? yesterday : end };
  const inputs = await loadOperatingInputs(ctx, establishmentIds, period, dbx);
  await readyInputs(inputs, establishmentIds);
  const actual = operatingResultFromInputs(inputs, period, establishmentIds, false).revenueHt;
  // C19-095 : un mois écoulé avec un objectif mais sans ventes connues (caisse branchée depuis) fausserait le pourcentage.
  const souffle = souffleur();
  const unknownMonths: string[] = [];
  const planned = [
    ...new Set(rows.filter((r) => toDecimal(r.revenueHt ?? "0", "Objectif").gt(0)).map((r) => r.month.slice(0, 7))),
  ]
    .filter((m) => m < period.to.slice(0, 7))
    .sort();
  for (const m of planned) {
    await souffle();
    const v = operatingResultFromInputs(inputs, monthOf(first(m)), establishmentIds, false).revenueHt.value;
    if (v === null || toDecimal(v, "CA").isZero()) unknownMonths.push(m);
  }
  return {
    year,
    ...goal,
    any: true,
    actual,
    unknownMonths,
    attainment: unknownMonths.length ? null : attainmentPct(actual.value, goal.targetToDate),
  };
}

/**
 * Enregistre l'objectif d'un mois ; `untilDecember` le recopie sur les mois suivants de la même année.
 * Toutes les cases vides : l'objectif du mois est supprimé.
 */
export async function saveBudget(
  ctx: AccessContext,
  input: BudgetInput,
  opts: { untilDecember?: boolean } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "budget.manage");
  const v = budgetSchema.parse(input);
  await requireEstablishment(ctx, v.establishmentId, dbx);
  const values = {
    revenueHt: v.revenueHt,
    covers: v.covers,
    chargesHt: v.chargesHt,
    foodCostPct: v.foodCostPct,
    beverageCostPct: v.beverageCostPct,
    laborCostPct: v.laborCostPct,
  };
  const empty = FIELDS.every((k) => values[k] === null);
  const [y, m] = v.month.split("-").map(Number) as [number, number];
  const months = opts.untilDecember
    ? Array.from({ length: 13 - m }, (_, i) => `${y}-${String(m + i).padStart(2, "0")}`)
    : [v.month];
  const t = schema.monthlyBudgets;
  await dbx.transaction(async (tx) => {
    for (const month of months) {
      if (empty) {
        await tx
          .delete(t)
          .where(
            and(
              eq(t.organizationId, ctx.organizationId),
              eq(t.establishmentId, v.establishmentId),
              eq(t.month, first(month)),
            ),
          );
      } else {
        await tx
          .insert(t)
          .values({
            organizationId: ctx.organizationId,
            establishmentId: v.establishmentId,
            month: first(month),
            ...values,
            updatedBy: ctx.userId,
          })
          .onConflictDoUpdate({
            target: [t.establishmentId, t.month],
            set: { ...values, revenueTtc: keptTtc(values.revenueHt), updatedBy: ctx.userId, updatedAt: new Date() },
            where: eq(t.organizationId, ctx.organizationId),
          });
      }
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: empty ? "budget.delete" : "budget.save",
      entityType: "establishment",
      entityId: v.establishmentId,
      after: { months, ...values },
    });
  });
  return { months: months.length, deleted: empty };
}

/**
 * Objectif de vente d'un mois tapé dans Administratif › Objectif (v0.805) : même ligne que Finance › Budget, sans toucher aux
 * autres objectifs du mois. `goal` null : retire l'objectif de vente.
 */
export async function saveSalesGoal(
  ctx: AccessContext,
  input: {
    establishmentId: string;
    month: string;
    goal: { revenueTtc: string; revenueHt: string; covers: number | null } | null;
  },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "budget.manage");
  const est = await requireEstablishment(ctx, input.establishmentId, dbx);
  if (!/^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/.test(input.month)) throw new BudgetError("Mois invalide.");
  const t = schema.monthlyBudgets;
  const values = {
    revenueHt: input.goal?.revenueHt ?? null,
    revenueTtc: input.goal?.revenueTtc ?? null,
    covers: input.goal?.covers ?? null,
    updatedBy: ctx.userId,
  };
  const at = and(
    eq(t.organizationId, ctx.organizationId),
    eq(t.establishmentId, est.id),
    eq(t.month, first(input.month)),
  );
  await dbx.transaction(async (tx) => {
    const [before] = await tx
      .select({ revenueHt: t.revenueHt, revenueTtc: t.revenueTtc, covers: t.covers })
      .from(t)
      .where(at)
      .for("update");
    if (before || input.goal)
      await tx
        .insert(t)
        .values({ organizationId: ctx.organizationId, establishmentId: est.id, month: first(input.month), ...values })
        .onConflictDoUpdate({
          target: [t.establishmentId, t.month],
          set: { ...values, updatedAt: new Date() },
          where: eq(t.organizationId, ctx.organizationId),
        });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "budget.sales_goal",
      entityType: "establishment",
      entityId: est.id,
      before: before ?? null,
      after: { month: input.month, ...input.goal },
    });
  });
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

type CostGoalKey = "foodCostPct" | "beverageCostPct" | "laborCostPct";
type GoalRow = Record<CostGoalKey, string | null> & { revenueHt: string | null };

/** Objectif de coût commun à plusieurs restaurants, pondéré par le CA visé ; null s'il en manque un. */
function weightedGoal(rows: readonly GoalRow[], k: CostGoalKey): D | null {
  if (!rows.length || rows.some((x) => x[k] === null)) return null;
  if (rows.length === 1) return toDecimal(rows[0]![k]!, k);
  if (rows.some((x) => x.revenueHt === null)) return null;
  const rev = rows.reduce<D>((a, x) => a.plus(toDecimal(x.revenueHt!, "CA")), new D(0));
  if (rev.isZero()) return null;
  return rows.reduce<D>((a, x) => a.plus(toDecimal(x[k]!, k).times(toDecimal(x.revenueHt!, "CA"))), new D(0)).div(rev);
}

export interface CostOverGoal {
  label: "nourriture" | "boissons";
  actual: Figure;
  target: string;
}

/**
 * Coût nourriture ou boissons au-dessus de l'objectif du mois, le plus grand écart ; null s'il est tenu ou incomparable.
 * Même calcul que la page Budget (C-03), à partir d'un résultat déjà lu : l'accueil ne relit que les objectifs (C08-166).
 */
export async function purchaseCostOverGoal(
  ctx: AccessContext,
  establishmentIds: string[],
  result: OperatingResult,
  period: Period,
  dbx: DB = defaultDb,
): Promise<CostOverGoal | null> {
  assertPermission(ctx, "finance.view");
  const t = schema.monthlyBudgets;
  const rows = await dbx
    .select()
    .from(t)
    .where(
      and(
        eq(t.organizationId, ctx.organizationId),
        inArray(t.establishmentId, establishmentIds),
        eq(t.month, monthOf(period.from).from),
      ),
    );
  if (rows.length !== establishmentIds.length) return null;
  const goals = [
    { label: "nourriture", side: "food", target: weightedGoal(rows, "foodCostPct") },
    { label: "boissons", side: "beverage", target: weightedGoal(rows, "beverageCostPct") },
  ] as const;
  if (goals.every((g) => g.target === null)) return null;
  const split = await revenueSplit(ctx, establishmentIds, period, dbx);
  const over = goals.flatMap((g) => {
    const actual = costOnSide(result, split, g.side);
    if (g.target === null || actual.value === null) return [];
    const gap = toDecimal(actual.value, actual.label).minus(g.target);
    return gap.gt(0) ? [{ label: g.label, actual, target: g.target.toDecimalPlaces(2).toFixed(2), gap }] : [];
  });
  const worst = over.sort((a, b) => b.gap.comparedTo(a.gap))[0];
  return worst ? { label: worst.label, actual: worst.actual, target: worst.target } : null;
}

/**
 * Budget du mois contre le réalisé estimé, pour un ou plusieurs établissements.
 * `complete` est faux si au moins un établissement n'a pas d'objectif ce mois-là : le cumul est alors partiel.
 */
export async function budgetVsActual(
  ctx: AccessContext,
  establishmentIds: string[],
  month: string,
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "finance.view");
  if (!/^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/.test(month)) throw new BudgetError("Mois invalide.");
  const period = monthOf(first(month));
  const t = schema.monthlyBudgets;
  const rows = establishmentIds.length
    ? await dbx
        .select()
        .from(t)
        .where(
          and(
            eq(t.organizationId, ctx.organizationId),
            inArray(t.establishmentId, establishmentIds),
            eq(t.month, period.from),
          ),
        )
    : [];
  const daysInMonth = Number(period.to.slice(8, 10));
  // Jours clos seulement, comme l'accueil (C19-130) : la journée en cours n'a pas encore ses ventes, la compter dans
  // l'objectif à date mettait chaque matin le restaurant « en retard » (0 % le 1er, 50 % le 2).
  const current = today >= period.from && today <= period.to;
  const elapsed = today < period.from ? 0 : current ? Number(today.slice(8, 10)) - 1 : daysInMonth;
  // Mois en cours : réalisé sur les jours écoulés, comme l'objectif au prorata ; sinon les charges mensuelles
  // (loyer, salaires) compteraient en entier face à un chiffre d'affaires partiel.
  const actualPeriod = current ? { from: period.from, to: elapsed ? addDaysIso(today, -1) : today } : period;
  // Achats manquants : mêmes dates que Mon argent, journée en cours comprise (C19-028).
  const gapPeriod = current ? { from: period.from, to: today } : period;
  // Même période l'an dernier : repère de la part des achats (C-02). Même règle de dates que Mon argent (mois en cours : mêmes
  // jours de la semaine), sinon les deux pages annonçaient deux montants manquants différents (C19-028).
  const [r, split, lastYear, untilToday, arrivals, pace] = await Promise.all([
    getOperatingResult(ctx, establishmentIds, actualPeriod, dbx),
    revenueSplit(ctx, establishmentIds, actualPeriod, dbx),
    getOperatingResult(ctx, establishmentIds, comparisonPeriod(gapPeriod, yearCompareMode(gapPeriod))!, dbx),
    gapPeriod.to === actualPeriod.to ? null : getOperatingResult(ctx, establishmentIds, gapPeriod, dbx),
    salesArrivals(ctx, establishmentIds, period, today, dbx),
    current ? goalPace(ctx, establishmentIds, month, addDaysIso(today, -1), today, dbx) : null,
  ]);
  // Ventes pas toutes reçues (C19-131) : ni retard sur l'objectif, ni ratio de coût trop haut ne peuvent être affirmés.
  const salesLate = r.revenueFromBooks === "all" ? [] : arrivals.late.filter((l) => l.missing >= 2);
  // C-03 (audit 21/12) : même base que Mon argent. Coût nourriture en % du CA nourriture, boissons en % du CA boissons,
  // quand la caisse range les ventes ; sinon le CA total, comme avant.
  const foodRatio = costOnSide(r, split, "food");
  const drinkRatio = costOnSide(r, split, "beverage");

  // Un objectif manquant sur un établissement rend le cumul incomparable au réalisé de tous : pas d'objectif affiché.
  const complete = rows.length > 0 && rows.length === establishmentIds.length;
  const sum = (k: "revenueHt" | "chargesHt" | "covers") => {
    const vals = rows.map((x) => x[k]);
    if (!complete || vals.some((x) => x === null)) return null;
    return vals.reduce<D>((acc, x) => acc.plus(toDecimal(String(x), k)), new D(0));
  };
  /** Objectif attendu à ce jour : chaque restaurant selon ses jours forts et ses fermetures. */
  const expected = (k: "revenueHt" | "covers") =>
    rows.reduce((a, x) => a.plus(new D(x[k] ?? 0).times(pace?.shares.get(x.establishmentId) ?? 0)), new D(0));
  const weighted = (k: CostGoalKey) => (complete ? weightedGoal(rows, k) : null);

  const volume = (
    key: "revenueHt" | "covers" | "chargesHt",
    label: string,
    unit: "EUR" | "count",
    actual: Figure,
    lowerIsBetter: boolean,
  ): BudgetLine => {
    const target = sum(key);
    const toDate =
      target === null || !current
        ? target
        : key === "chargesHt"
          ? target.times(elapsed).div(daysInMonth)
          : expected(key);
    const a = actual.value === null ? null : toDecimal(actual.value, label);
    const attainment =
      toDate === null || a === null || toDate.isZero() ? null : a.div(toDate).times(100).toDecimalPlaces(1);
    const held = attainment === null ? null : lowerIsBetter ? attainment.lte(100) : attainment.gte(100);
    const favourable = !lowerIsBetter && held === false && salesLate.length ? null : held;
    const fmt = (x: D | null) =>
      x === null ? null : unit === "count" ? x.toDecimalPlaces(0).toFixed(0) : x.toDecimalPlaces(2).toFixed(2);
    return {
      key,
      label,
      unit,
      target: fmt(target),
      targetToDate: current ? fmt(toDate) : null,
      actual,
      attainment: attainment?.toFixed(1) ?? null,
      gapPts: null,
      favourable,
    };
  };
  const ratio = (key: CostGoalKey, label: string, actual: Figure): BudgetLine => {
    const target = weighted(key);
    const gap =
      target === null || actual.value === null ? null : toDecimal(actual.value, label).minus(target).toDecimalPlaces(2);
    return {
      key,
      label,
      unit: "percent",
      target: target?.toDecimalPlaces(2).toFixed(2) ?? null,
      targetToDate: null,
      actual,
      attainment: null,
      gapPts: gap?.toFixed(2) ?? null,
      favourable: gap === null || (current && !elapsed) || (salesLate.length && gap.gt(0)) ? null : gap.lte(0),
    };
  };

  const lines: BudgetLine[] = [
    volume("revenueHt", "Chiffre d'affaires HT", "EUR", r.revenueHt, false),
    volume("covers", "Couverts", "count", r.covers, false),
    volume("chargesHt", "Charges d'exploitation HT", "EUR", r.chargesHt, true),
    ratio("foodCostPct", "Coût nourriture", foodRatio),
    ratio("beverageCostPct", "Coût boissons", drinkRatio),
    ratio("laborCostPct", "Coût du personnel", r.laborCostRatio),
  ];
  // Achats bien plus bas que d'habitude = factures sans doute pas encore arrivées : les coûts « tenus » sont trompeurs.
  const g = untilToday ?? r;
  const gap = purchasesGap(
    { purchasesHt: goodsHt(g.chargesByCategory), revenueHt: g.revenueHt.value },
    { purchasesHt: goodsHt(lastYear.chargesByCategory), revenueHt: lastYear.revenueHt.value },
  );
  return {
    month,
    period,
    purchasesGap: gap,
    salesLate,
    elapsed,
    daysInMonth,
    /** Jours d'ouverture qui restent, aujourd'hui compris ; null hors du mois en cours. */
    openDaysLeft: pace?.openDaysLeft ?? null,
    current,
    budgeted: rows.length,
    establishments: establishmentIds.length,
    complete,
    // C19-232 : un coût « tenu » parce que ses factures manquent n'est pas un objectif tenu.
    lines: gap
      ? lines.map((l) =>
          l.favourable && ["chargesHt", "foodCostPct", "beverageCostPct"].includes(l.key)
            ? { ...l, favourable: null }
            : l,
        )
      : lines,
  };
}

/* ------------------------------------------------------------------------------------------------------------------
 * Objectifs calculés depuis l'historique (FIN-BUDGET-002, v0.140.0)
 * ---------------------------------------------------------------------------------------------------------------- */

const daysOf = (p: Period) =>
  Math.round((Date.parse(`${p.to}T00:00:00Z`) - Date.parse(`${p.from}T00:00:00Z`)) / 86_400_000) + 1;

/** Base d'un mois visé : même mois N−1 ou mois précédent. */
export function basisPeriod(month: string, basis: BudgetBasis): Period {
  const p = monthOf(first(month));
  return basis === "last_year" ? sameYearsBack(p, 1) : monthOf(addDaysIso(p.from, -1));
}

/** Jours de base au-dessous desquels un mois commencé (ou un restaurant qui ouvre) ne dit rien du mois entier. */
const MIN_BASE_DAYS = 7;

/**
 * Jours connus de la base (C19-256) : un mois en cours s'arrête à hier, un premier mois d'ouverture commence à la première
 * vente. Comptés comme des mois entiers, 25 jours de décembre donnaient un objectif de janvier 20 % trop bas. null : pas
 * encore 7 jours connus.
 */
export function knownBase(p: Period, today: string, firstSale: string | null): Period | null {
  const yesterday = addDaysIso(today, -1);
  const opened = firstSale !== null && firstSale > addDaysIso(p.from, MIN_BASE_DAYS - 1) && firstSale <= p.to;
  const known = { from: opened ? firstSale : p.from, to: p.to < yesterday ? p.to : yesterday };
  return known.from <= known.to && (known.to === p.to || daysOf(known) >= MIN_BASE_DAYS) ? known : null;
}

async function firstSaleOf(ctx: AccessContext, establishmentId: string, dbx: DB): Promise<string | null> {
  const e = schema.salesEntries;
  const [r] = await dbx
    .select({ day: min(e.businessDate) })
    .from(e)
    .where(and(eq(e.organizationId, ctx.organizationId), eq(e.establishmentId, establishmentId)));
  return r?.day ?? null;
}

/**
 * Base d'un mois, arrêtée à la dernière vente reçue quand un jour d'ouverture au moins manque ensuite (C19-263) : 23 jours
 * de ventes comptés comme 25 donnaient un objectif 8 % trop bas. Jour de repos, jour férié ou fermeture notée : rien ne manque.
 */
async function receivedBase(
  ctx: AccessContext,
  establishmentId: string,
  whole: Period,
  today: string,
  firstSale: string | null,
  dbx: DB,
): Promise<{ period: Period | null; salesUntil: string | null; holes: SalesHole[] }> {
  const p = knownBase(whole, today, firstSale);
  if (!p) return { period: null, salesUntil: null, holes: [] };
  const { late, holes } = await salesArrivals(ctx, [establishmentId], p, today, dbx);
  const until = late[0]?.until ?? null;
  // Aucune vente dans le mois : son chiffre d'affaires est manquant ou vient de l'historique importé.
  if (!until || until < p.from) return { period: p, salesUntil: null, holes };
  const cut = { from: p.from, to: until };
  return { period: daysOf(cut) >= MIN_BASE_DAYS ? cut : null, salesUntil: until, holes };
}

type HistoryTotal = { revenueHt: string | null; covers: number | null } | undefined;

/**
 * Base d'un mois. Sans vente enregistrée ce mois-là, le CA HT et les couverts viennent de l'historique mensuel importé
 * des exports Cashpad (v0.657.0), s'il existe ; `revenueFrom` le dit à l'écran. Les charges restent celles d'ALTAIR.
 */
function baseFrom(r: OperatingResult, p: Period, hist?: HistoryTotal, split: RevenueSplit | null = null) {
  const cat = (c: "food" | "beverage" | "payroll") =>
    r.chargesByCategory.find((x) => x.category === c)?.amountHt ?? null;
  const fromHistory = r.revenueHt.value === null && !!hist?.revenueHt;
  return {
    revenueHt: fromHistory ? new D(hist!.revenueHt!).toFixed(2) : r.revenueHt.value,
    revenueFrom: (fromHistory ? "historique" : "ventes") as "historique" | "ventes",
    covers: r.covers.value ?? (fromHistory && hist!.covers !== null ? String(hist!.covers) : null),
    chargesHt: r.chargesHt.value,
    food: cat("food"),
    beverage: cat("beverage"),
    payroll: cat("payroll"),
    // C19-094 : même base que le réalisé en face (CA nourriture, CA boissons), sinon l'objectif est toujours trop bas.
    foodRevenueHt: split?.foodHt ?? null,
    drinksRevenueHt: split?.drinksHt ?? null,
    days: daysOf(p),
  };
}

/** Factures d'achat manquantes : ces lignes n'ont pas de base fiable, la valeur déjà saisie reste en place (C19-257). */
const withoutShortPurchases = (base: ReturnType<typeof baseFrom>, gap: PurchasesGap | null) =>
  gap ? { ...base, chargesHt: null, food: null, beverage: null } : base;

/** Lit une seule fois l'enveloppe des périodes demandées, puis calcule chacune sans relire la base. */
async function resultsFor(ctx: AccessContext, establishmentId: string, periods: Period[], dbx: DB) {
  const from = periods.map((p) => p.from).sort()[0]!;
  const to = periods
    .map((p) => p.to)
    .sort()
    .pop()!;
  const inputs = await loadOperatingInputs(ctx, [establishmentId], { from, to }, dbx);
  await readyInputs(inputs, [establishmentId]);
  const souffle = souffleur();
  const out: ReturnType<typeof operatingResultFromInputs>[] = [];
  for (const p of periods) {
    await souffle();
    out.push(operatingResultFromInputs(inputs, p, [establishmentId], false));
  }
  return out;
}

function checkGrowth(raw: string) {
  const g = parseGrowthPct(raw);
  if (g === null) throw new BudgetError("Évolution invalide : un pourcentage entre −90 et +500 (ex. 5 ou -3,5).");
  return g;
}

export type HistoryPreview = {
  month: string;
  basis: BudgetBasis;
  growthPct: string;
  basePeriod: Period;
  /** Vrai quand la base ne compte qu'une partie du mois (mois en cours, ouverture en cours de mois). */
  basePartial: boolean;
  /** Dernière vente reçue quand il en manque ensuite : la base s'arrête à ce jour. */
  baseSalesUntil: string | null;
  /** Trous d'au moins trois jours d'ouverture dans la base : l'objectif calculé est trop bas (C19-264). */
  baseHoles: string | null;
  /** Factures d'achat sans doute manquantes dans la base : ni charges ni coût nourriture ou boissons calculés. */
  basePurchasesGap: PurchasesGap | null;
  base: ReturnType<typeof baseFrom>;
  targets: BudgetTargets;
  /** Objectif de chaque jour du mois : CA du même jour de la semaine 364 jours plus tôt × (1 + g). */
  days: { date: string; baseDate: string; baseRevenueHt: string | null; targetHt: string | null }[];
  daysTotalHt: string | null;
  daysWithoutBase: number;
};

/** Aperçu, sans rien enregistrer : objectifs du mois et objectifs jour par jour. */
export async function budgetFromHistory(
  ctx: AccessContext,
  establishmentId: string,
  month: string,
  basis: BudgetBasis,
  growthRaw: string,
  today: string,
  dbx: DB = defaultDb,
): Promise<HistoryPreview> {
  assertPermission(ctx, "finance.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  if (!/^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/.test(month)) throw new BudgetError("Mois invalide.");
  const growthPct = checkGrowth(growthRaw);
  const target = monthOf(first(month));
  const whole = basisPeriod(month, basis);
  const firstSale = await firstSaleOf(ctx, establishmentId, dbx);
  const { period: bp, salesUntil, holes } = await receivedBase(ctx, establishmentId, whole, today, firstSale, dbx);
  if (!bp)
    throw new BudgetError(
      salesUntil
        ? `Dernière vente reçue le ${salesUntil.split("-").reverse().join("/")} : il faut au moins ${MIN_BASE_DAYS} jours de ventes dans le mois de base. Importez la suite, ou choisissez l'autre comparaison.`
        : `Le mois de base n'a pas encore ${MIN_BASE_DAYS} jours terminés : choisissez l'autre comparaison, ou revenez plus tard.`,
    );
  const dayWindow: Period = { from: addDaysIso(target.from, -364), to: addDaysIso(target.to, -364) };
  const [r, rd] = await resultsFor(ctx, establishmentId, [bp, dayWindow], dbx);
  const hist = await historyTotalsFor(ctx, establishmentId, [whole.from], dbx);
  const split = await revenueSplit(ctx, [establishmentId], bp, dbx);
  const gap = await basePurchasesGap(ctx, establishmentId, bp, r!, dbx);
  const base = withoutShortPurchases(baseFrom(r!, bp, hist.get(whole.from), split), gap);
  // Un jour sans vente enregistrée (fermeture ou import manquant) n'a pas de base : jamais un objectif à 0.
  const byDay = new Map(
    rd!.dailyRevenueHt.filter((x) => !toDecimal(x.amountHt, "CA du jour").isZero()).map((x) => [x.date, x.amountHt]),
  );
  const days = Array.from({ length: daysOf(target) }, (_, i) => {
    const date = addDaysIso(target.from, i),
      baseDate = addDaysIso(date, -364);
    const baseRevenueHt = byDay.get(baseDate) ?? null;
    return { date, baseDate, baseRevenueHt, targetHt: dayTarget(baseRevenueHt, growthPct) };
  });
  const known = days.filter((d) => d.targetHt !== null);
  return {
    month,
    basis,
    growthPct,
    basePeriod: bp,
    basePartial: bp.from !== whole.from || bp.to !== whole.to,
    baseSalesUntil: salesUntil,
    baseHoles: salesHolesNotice(holes, new Map()),
    basePurchasesGap: gap,
    base,
    targets: targetsFromBase(base, daysOf(target), growthPct),
    days,
    daysTotalHt: known.length
      ? known.reduce<D>((a, d) => a.plus(toDecimal(d.targetHt!, "objectif")), new D(0)).toFixed(2)
      : null,
    daysWithoutBase: days.length - known.length,
  };
}

/**
 * Enregistre les objectifs calculés pour le mois (ou pour chaque mois jusqu'en décembre, chacun depuis son propre mois
 * N−1). Seules les valeurs calculées remplacent l'objectif existant : une base manquante laisse la valeur saisie en place.
 */
export async function applyBudgetFromHistory(
  ctx: AccessContext,
  input: {
    establishmentId: string;
    month: string;
    basis: BudgetBasis;
    growthPct: string;
    today: string;
    untilDecember?: boolean;
  },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "budget.manage");
  await requireEstablishment(ctx, input.establishmentId, dbx);
  if (!/^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/.test(input.month)) throw new BudgetError("Mois invalide.");
  const growthPct = checkGrowth(input.growthPct);
  if (input.untilDecember && input.basis !== "last_year")
    throw new BudgetError("Jusqu'en décembre : seule la base « même mois de l'année précédente » est possible.");
  const [y, m] = input.month.split("-").map(Number) as [number, number];
  const months = input.untilDecember
    ? Array.from({ length: 13 - m }, (_, i) => `${y}-${String(m + i).padStart(2, "0")}`)
    : [input.month];
  const wholes = months.map((mo) => basisPeriod(mo, input.basis));
  const firstSale = await firstSaleOf(ctx, input.establishmentId, dbx);
  const known: (Period | null)[] = [];
  for (const w of wholes)
    known.push((await receivedBase(ctx, input.establishmentId, w, input.today, firstSale, dbx)).period);
  const bases = known.map((k, i) => k ?? wholes[i]!);
  const results = await resultsFor(ctx, input.establishmentId, bases, dbx);
  const hist = await historyTotalsFor(
    ctx,
    input.establishmentId,
    wholes.map((b) => b.from),
    dbx,
  );
  const splits = await Promise.all(bases.map((b) => revenueSplit(ctx, [input.establishmentId], b, dbx)));
  const gaps: (PurchasesGap | null)[] = [];
  for (const [i, b] of bases.entries())
    gaps.push(known[i] ? await basePurchasesGap(ctx, input.establishmentId, b, results[i]!, dbx) : null);
  const t = schema.monthlyBudgets;
  const written: { month: string; values: Record<string, string | number> }[] = [];
  let skipped = 0;
  await dbx.transaction(async (tx) => {
    for (const [i, month] of months.entries()) {
      if (!known[i]) {
        skipped++;
        continue;
      }
      const tg = targetsFromBase(
        withoutShortPurchases(baseFrom(results[i]!, bases[i]!, hist.get(wholes[i]!.from), splits[i]), gaps[i]!),
        daysOf(monthOf(first(month))),
        growthPct,
      );
      const values = Object.fromEntries(
        Object.entries({
          revenueHt: tg.revenueHt,
          covers: tg.covers,
          chargesHt: tg.chargesHt,
          foodCostPct: tg.foodCostPct,
          beverageCostPct: tg.beverageCostPct,
          laborCostPct: tg.laborCostPct,
        }).filter(([, v]) => v !== null),
      ) as Record<string, string | number>;
      if (!Object.keys(values).length) {
        skipped++;
        continue;
      }
      await tx
        .insert(t)
        .values({
          organizationId: ctx.organizationId,
          establishmentId: input.establishmentId,
          month: first(month),
          ...values,
          updatedBy: ctx.userId,
        })
        .onConflictDoUpdate({
          target: [t.establishmentId, t.month],
          set: { ...values, revenueTtc: keptTtc(values.revenueHt), updatedBy: ctx.userId, updatedAt: new Date() },
          where: eq(t.organizationId, ctx.organizationId),
        });
      written.push({ month, values });
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "budget.from_history",
      entityType: "establishment",
      entityId: input.establishmentId,
      after: { basis: input.basis, growthPct, months: written, skipped },
    });
  });
  return { written: written.length, skipped };
}
