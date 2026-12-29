import { internChargedRate } from "@/lib/team/internships";
import { typedNumber } from "@/lib/format/nombre-saisi";
import { heuresSaisies } from "@/lib/format/heures-saisies";
import { and, eq, sql, not, gte, lte } from "drizzle-orm";
import { z } from "zod";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { expectedShift, halfAbsent } from "@/lib/services/team/expected-shifts";
import { MAX_REAL_BREAK_MINUTES } from "@/lib/team/emargement";
import { type AccessContext, assertPermission, hasPermission } from "@/lib/auth/permissions";
import { seesLaborCost } from "@/lib/team/labor-cost-privacy";
import { D, chargeRateAt } from "@/lib/finance";
import {
  TIME_RE,
  shiftEncoreVu,
  span,
  mondayOf,
  addDays,
  workedMinutes,
  realWorkedMinutes,
  grossCost,
  hourlyRate,
  productivity,
  costPct,
} from "@/lib/team/planning";
import { writeAudit } from "@/lib/services/core/audit";
import { tellHoursCut } from "@/lib/services/team/alertes-salarie";
import { requireEstablishment } from "@/lib/services/core/scope";
import {
  loadShift,
  assertEncoreVu,
  ShiftChangedError,
  sameVersion,
  openPeriod,
} from "@/lib/services/team/planning-shifts-commun";
import { validationReason } from "@/lib/services/team/planning";
import { PlanningError, todayParis, isoDate } from "@/lib/services/team/planning-commun";
import { fullWeek, forViewer } from "@/lib/services/team/planning-semaine";

export const validationSchema = z.object({
  noShow: z
    .union([z.boolean(), z.literal("on"), z.literal("")])
    .optional()
    .transform((v) => v === true || v === "on"),
  actualStart: z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => v === null || TIME_RE.test(v), "Heure au format HH:MM"),
  actualEnd: z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => v === null || TIME_RE.test(v), "Heure au format HH:MM"),
  actualBreakMinutes: z
    .union([z.number(), z.string()])
    .optional()
    .nullable()
    .transform((v) => (v === undefined || v === null || v === "" ? null : Number(v)))
    .refine(
      (v) => v === null || (Number.isInteger(v) && v >= 0 && v <= MAX_REAL_BREAK_MINUTES),
      `Pause réelle entre 0 et ${MAX_REAL_BREAK_MINUTES} minutes`,
    ),
  meals: z
    .union([z.number(), z.string()])
    .optional()
    .transform((v) => (v === undefined || v === "" ? 0 : Number(v)))
    .refine((v) => Number.isInteger(v) && v >= 0 && v <= 3, "Repas : 0 à 3"),
  /** Obligatoire pour corriger un shift déjà validé (FIN-005). */
  reason: z.string().optional().nullable(),
});
export type ValidationInput = z.input<typeof validationSchema>;

/** Valide un shift passé avec ses heures réelles (par défaut celles prévues). Ne modifie pas le planning publié. */
export async function validateShift(
  ctx: AccessContext,
  id: string,
  input: ValidationInput,
  dbx: DB = defaultDb,
  vu?: string | null,
) {
  assertPermission(ctx, "team.manage");
  const before = await loadShift(ctx, id, dbx);
  if (!before.employeeId)
    throw new PlanningError("Un shift à pourvoir ne se valide pas : affectez d'abord un salarié.");
  if (before.date > todayParis()) throw new PlanningError("Un shift ne se valide qu'une fois le jour arrivé.");
  if (!shiftEncoreVu(vu, before)) throw new ShiftChangedError(before);
  const v = validationSchema.parse(input);
  const actual = { startTime: v.actualStart ?? before.startTime, endTime: v.actualEnd ?? before.endTime };
  // Même validation renvoyée après une coupure de réseau : déjà faite.
  if (
    before.validatedAt &&
    !v.reason &&
    before.noShow === v.noShow &&
    (v.noShow ||
      (before.actualStart === actual.startTime &&
        before.actualEnd === actual.endTime &&
        before.actualBreakMinutes === (v.actualBreakMinutes ?? before.breakMinutes) &&
        before.meals === v.meals))
  )
    return before;
  const reason = before.validatedAt ? validationReason(v.reason) : null;
  if (actual.startTime === actual.endTime && !v.noShow)
    throw new PlanningError("Heures réelles : la fin doit différer du début.");
  if (!v.noShow && (v.actualBreakMinutes ?? before.breakMinutes) >= span(actual).end - span(actual).start)
    throw new PlanningError("La pause dépasse la durée travaillée.");
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .update(schema.shifts)
      .set({
        actualStart: v.noShow ? null : actual.startTime,
        actualEnd: v.noShow ? null : actual.endTime,
        actualBreakMinutes: v.noShow ? null : (v.actualBreakMinutes ?? before.breakMinutes),
        meals: v.noShow ? 0 : v.meals,
        noShow: v.noShow,
        validatedAt: new Date(),
        validatedBy: ctx.userId,
        updatedAt: new Date(),
      })
      // Validé entre-temps par quelqu'un d'autre : ses heures ne sont pas remplacées sans motif (AP-106). Horaires changés
      // entre-temps : la validation ne porte pas sur les anciens (C12-075).
      .where(and(eq(schema.shifts.id, id), sameVersion(before)))
      .returning();
    if (!row) {
      const now = await loadShift(ctx, id, tx as unknown as DB);
      if (now.validatedAt && !before.validatedAt)
        throw new PlanningError(
          "Ce shift vient d'être validé par quelqu'un d'autre : actualisez la page pour voir ses heures.",
        );
      throw new ShiftChangedError(now);
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: reason ? "shift.validation_corrected" : "shift.validate",
      entityType: "shift",
      entityId: id,
      before,
      after: reason ? { ...row, reason } : row,
    });
    await tellHoursCut(tx, ctx, row);
    return row!;
  });
}

/**
 * Annule la validation d'un shift : les heures réelles sont effacées, le planning montre de nouveau les heures pointées.
 * `reasonInput = null` (v0.633.1, bouton « Dévalider » de la petite fenêtre, demande de Jonas du 19/12) : sans motif, comme
 * la modification directe d'un shift validé (choix du 06/12). Les repas du shift sont gardés dans tous les cas. Mois clos : refusé
 * (loadShift → openPeriod, verrou RH compris). Toujours noté au journal (`shift.unvalidate`).
 */
export async function unvalidateShift(
  ctx: AccessContext,
  id: string,
  reasonInput: string | null,
  dbx: DB = defaultDb,
  vu?: string | null,
) {
  assertPermission(ctx, "team.manage");
  const reason = reasonInput === null ? null : validationReason(reasonInput);
  const before = await loadShift(ctx, id, dbx);
  if (!before.validatedAt) throw new PlanningError("Ce shift n'est pas validé.");
  assertEncoreVu(vu, before);
  await dbx.transaction(async (tx) => {
    const [row] = await tx
      .update(schema.shifts)
      .set({
        actualStart: null,
        actualEnd: null,
        actualBreakMinutes: null,
        // Toujours gardés, avec ou sans motif : remis à zéro, le repas prévu manquait à la paie après une correction (AP-105).
        meals: before.meals,
        noShow: false,
        validatedAt: null,
        validatedBy: null,
        updatedAt: new Date(),
      })
      .where(and(eq(schema.shifts.id, id), sameVersion(before)))
      .returning({ id: schema.shifts.id });
    // Heures corrigées entre-temps par un collègue : elles ne sont pas effacées sans avoir été vues (C12-075).
    if (!row) throw new ShiftChangedError(await loadShift(ctx, id, tx as unknown as DB));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "shift.unvalidate",
      entityType: "shift",
      entityId: id,
      before,
      after: reason === null ? { quick: true } : { reason },
    });
  });
}

/**
 * Valide « tel que prévu » les shifts affectés et non validés d'une journée passée, sauf ceux des salariés qui ont pointé
 * ce jour-là (ils passent par l'émargement, avec leurs heures pointées).
 */
export async function validateDay(
  ctx: AccessContext,
  establishmentId: string,
  date: string,
  opts: { mealsPerShift?: number } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const d = isoDate.parse(date);
  if (d > todayParis()) throw new PlanningError("Une journée ne se valide qu'une fois arrivée.");
  await openPeriod(dbx, ctx, establishmentId, d);
  const meals = Math.min(3, Math.max(0, opts.mealsPerShift ?? 0));
  return dbx.transaction(async (tx) => {
    const rows = await tx
      .update(schema.shifts)
      .set({
        actualStart: sql`${schema.shifts.startTime}`,
        actualEnd: sql`${schema.shifts.endTime}`,
        actualBreakMinutes: sql`${schema.shifts.breakMinutes}`,
        // Repas déjà prévus sur le shift : gardés. Le nombre choisi complète ceux qui n'en ont aucun (C02-083).
        meals: sql`case when ${schema.shifts.meals} > 0 then ${schema.shifts.meals} else ${meals} end`,
        noShow: false,
        validatedAt: new Date(),
        validatedBy: ctx.userId,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(schema.shifts.organizationId, ctx.organizationId),
          eq(schema.shifts.establishmentId, establishmentId),
          eq(schema.shifts.date, d),
          sql`${schema.shifts.employeeId} is not null`,
          sql`${schema.shifts.validatedAt} is null`,
          // Absent : son service n'a pas été fait (C02-045). Absent une partie du service : heures à saisir à la main.
          expectedShift(),
          not(halfAbsent()),
          // Audit ChatGPT PEO-02 (v0.565) : un salarié qui a pointé ce jour-là se valide depuis l'émargement, avec ses
          // heures pointées (écart et motif), jamais « tel que prévu ».
          sql`not exists (select 1 from ${schema.clockEvents} ce where ce.organization_id = ${schema.shifts.organizationId}
            and ce.employee_id = ${schema.shifts.employeeId} and ce.day = ${schema.shifts.date}
            and ce.status <> 'annule')`,
        ),
      )
      .returning({ id: schema.shifts.id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "planning.validate_day",
      entityType: "establishment",
      entityId: establishmentId,
      after: { date: d, count: rows.length, meals },
    });
    return rows.length;
  });
}

const moneyInput = (label: string) =>
  z
    .string()
    .optional()
    .nullable()
    .transform((v) => (v ? typedNumber(v) : null))
    .refine((v) => v === null || /^\d{1,9}(\.\d{1,2})?$/.test(v), `${label} invalide`);

/** « 600 », « 580,5 » ou « 120h30 ». */
const hoursInput = z
  .string()
  .optional()
  .nullable()
  .transform((v) => (v?.trim() ? heuresSaisies(v) : null))
  .refine((v) => v === null || /^\d{1,5}(\.\d{1,2})?$/.test(v), "Heures prévues invalides (ex. 600 ou 580h30)");

/** Budget de la semaine : chiffre d'affaires HT prévu et heures prévues. */
export async function setWeekBudget(
  ctx: AccessContext,
  establishmentId: string,
  anyDate: string,
  input: { salesForecastHt?: string | null; hoursBudget?: string | null },
  dbx: DB = defaultDb,
  /** Cases non touchées : elles gardent ce qu'un collègue y a mis entre-temps (C02-141). */
  untouched: ReadonlySet<string> = new Set(),
) {
  assertPermission(ctx, "team.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const monday = mondayOf(isoDate.parse(anyDate));
  const v = z.object({ salesForecastHt: moneyInput("Chiffre d'affaires prévu"), hoursBudget: hoursInput }).parse(input);
  await dbx.transaction(async (tx) => {
    await tx
      .insert(schema.planningWeeks)
      .values({
        organizationId: ctx.organizationId,
        establishmentId,
        weekStart: monday,
        salesForecastHt: v.salesForecastHt,
        hoursBudget: v.hoursBudget,
      })
      .onConflictDoUpdate({
        target: [schema.planningWeeks.establishmentId, schema.planningWeeks.weekStart],
        set: {
          salesForecastHt: untouched.has("salesForecastHt")
            ? sql`${schema.planningWeeks.salesForecastHt}`
            : v.salesForecastHt,
          hoursBudget: untouched.has("hoursBudget") ? sql`${schema.planningWeeks.hoursBudget}` : v.hoursBudget,
        },
      });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "planning.budget",
      entityType: "establishment",
      entityId: establishmentId,
      after: { weekStart: monday, ...v },
    });
  });
}

/**
 * Budget vs réel de la semaine, par jour : heures planifiées et réelles (shifts validés), coût brut estimé,
 * chiffre d'affaires HT importé (si le rôle voit les ventes), productivité et coût en % du CA.
 * Coût et CA absents = null (« Donnée manquante »), jamais 0.
 */
export async function weekPerformance(
  ctx: AccessContext,
  establishmentId: string,
  anyDate: string,
  dbx: DB = defaultDb,
) {
  const w = await fullWeek(ctx, establishmentId, anyDate, dbx);
  // Coût du jour comme de la semaine : réservé à la paie ou à la finance (C13-008, C13-112).
  const laborSeen = seesLaborCost(ctx);
  const canSales = hasPermission(ctx, "sales.view");
  const sales = canSales
    ? await dbx
        .select({ date: schema.salesEntries.businessDate, ht: sql<string>`sum(${schema.salesEntries.amountHt})` })
        .from(schema.salesEntries)
        .where(
          and(
            eq(schema.salesEntries.organizationId, ctx.organizationId),
            eq(schema.salesEntries.establishmentId, establishmentId),
            gte(schema.salesEntries.businessDate, w.monday),
            lte(schema.salesEntries.businessDate, addDays(w.monday, 6)),
          ),
        )
        .groupBy(schema.salesEntries.businessDate)
    : [];
  const salesBy = new Map(sales.map((x) => [x.date, new D(x.ht)]));
  // Taux du jour, pas celui du début de semaine : un avenant peut commencer un mercredi (C12-166).
  const rowOf = new Map(w.rows.map((r) => [r.employee.id, r]));
  const days = w.days.map((date) => {
    const list = w.rows.flatMap((r) => r.shifts).filter((x) => x.date === date && !w.idleShifts.has(x.id));
    const planned = list.reduce((n, x) => n + workedMinutes(x), 0);
    const validated = list.filter((x) => x.validatedAt);
    const real = validated.reduce((n, x) => n + (realWorkedMinutes(x) ?? 0), 0);
    // `charged` : la part soumise aux cotisations, plus petite que le coût quand un stagiaire est présent (C02-311).
    const costOf = (pick: (x: (typeof list)[number]) => number, charged = false) => {
      let t = new D(0);
      for (const x of list) {
        const m = pick(x);
        if (!m) continue;
        const row = rowOf.get(x.employeeId!);
        const contract = row?.contractByDay[date] ?? row?.contract ?? null;
        const r = hourlyRate(contract);
        if (!r) return null;
        const part = charged ? internChargedRate(contract, r.toFixed(), date) : undefined;
        t = t.plus(grossCost(m, part === undefined ? r : new D(part)));
      }
      return t;
    };
    const plannedCost = costOf((x) => workedMinutes(x));
    const realCost = validated.length ? costOf((x) => realWorkedMinutes(x) ?? 0) : null;
    const salesHt = salesBy.get(date) ?? null;
    const allValidated = list.length > 0 && validated.length === list.length;
    return {
      date,
      plannedMinutes: planned,
      realMinutes: validated.length ? real : null,
      shiftCount: list.length,
      validatedCount: validated.length,
      allValidated,
      plannedCost,
      realCost,
      plannedCharged: costOf((x) => workedMinutes(x), true),
      realCharged: validated.length ? costOf((x) => realWorkedMinutes(x) ?? 0, true) : null,
      salesHt,
      productivity: productivity(salesHt, allValidated ? real : planned),
      costPct: costPct(allValidated ? realCost : plannedCost, salesHt),
    };
  });
  const sum = (xs: (D | null)[]) => (xs.every((x) => x !== null) ? xs.reduce<D>((t, x) => t.plus(x!), new D(0)) : null);
  const plannedMinutes = days.reduce((n, d) => n + d.plannedMinutes, 0);
  const realMinutes = days.reduce((n, d) => n + (d.realMinutes ?? 0), 0);
  const salesDays = days.filter((d) => d.salesHt);
  const salesHt = salesDays.length ? sum(salesDays.map((d) => d.salesHt)) : null;
  const plannedCost = laborSeen ? sum(days.map((d) => d.plannedCost)) : null;
  const realCost =
    laborSeen && days.some((d) => d.realCost) ? sum(days.filter((d) => d.validatedCount).map((d) => d.realCost)) : null;
  // Semaine en cours : seulement les heures et le coût des jours dont le CA est connu. Trois jours de ventes divisés par sept
  // jours d'heures donnaient une productivité trop basse et un coût trop lourd (C02-090).
  const salesMinutes = salesDays.reduce((n, d) => n + (d.allValidated ? (d.realMinutes ?? 0) : d.plannedMinutes), 0);
  const salesCost =
    salesDays.length && laborSeen ? sum(salesDays.map((d) => (d.allValidated ? d.realCost : d.plannedCost))) : null;
  const allValidated = days.every((d) => d.shiftCount === 0 || d.allValidated) && days.some((d) => d.shiftCount);
  const hoursBudgetMin = w.budget.hoursBudget ? Number(w.budget.hoursBudget.times(60).toFixed(0)) : null;
  // Coût chargé estimé (K-038) : coût brut du jour × (1 + coefficient de charges patronales en vigueur ce jour-là),
  // coefficient saisi dans Finance › Masse salariale (à valider par l'expert-comptable). Sans coefficient : null.
  const p = schema.payrollParameters;
  const versions = (
    await dbx
      .select()
      .from(p)
      .where(
        and(
          eq(p.organizationId, ctx.organizationId),
          eq(p.establishmentId, establishmentId),
          lte(p.effectiveFrom, addDays(w.monday, 6)),
        ),
      )
  ).map((v) => ({
    establishmentId: v.establishmentId,
    effectiveFrom: v.effectiveFrom,
    employerChargePct: v.employerChargePct,
    sourceNote: v.sourceNote,
  }));
  type Day = (typeof days)[number];
  const loadedOf = (pick: (d: Day) => D | null, charged: (d: Day) => D | null, only: (d: Day) => boolean) => {
    let t = new D(0);
    for (const d of days.filter(only)) {
      const cost = pick(d);
      if (cost === null) return null;
      if (cost.isZero()) continue;
      const v = chargeRateAt(versions, establishmentId, d.date);
      if (!v?.employerChargePct) return null;
      t = t.plus(cost).plus((charged(d) ?? cost).times(v.employerChargePct).div(100));
    }
    return t.toDecimalPlaces(2, D.ROUND_HALF_UP);
  };
  const coefNow = chargeRateAt(versions, establishmentId, addDays(w.monday, 6));
  const loaded = {
    coefficient: coefNow?.employerChargePct ?? null,
    sourceNote: coefNow?.sourceNote ?? null,
    planned: plannedCost
      ? loadedOf(
          (d) => d.plannedCost,
          (d) => d.plannedCharged,
          () => true,
        )
      : null,
    real: realCost
      ? loadedOf(
          (d) => d.realCost,
          (d) => d.realCharged,
          (d) => d.validatedCount > 0,
        )
      : null,
  };
  return {
    week: forViewer(ctx, w),
    canSales,
    laborSeen,
    days: laborSeen ? days : days.map((d) => ({ ...d, plannedCost: null, realCost: null, costPct: null })),
    salesDaysCount: salesDays.length,
    loaded,
    totals: {
      plannedMinutes,
      realMinutes,
      validatedShifts: days.reduce((n, d) => n + d.validatedCount, 0),
      shifts: days.reduce((n, d) => n + d.shiftCount, 0),
      allValidated,
      plannedCost,
      realCost,
      salesHt,
      meals: w.rows.reduce((n, r) => n + r.meals, 0),
      productivity: productivity(salesHt, salesMinutes),
      costPct: costPct(salesCost, salesHt),
    },
    forecast: {
      salesHt: w.budget.salesForecastHt,
      hoursMinutes: hoursBudgetMin,
      productivity: productivity(w.budget.salesForecastHt, hoursBudgetMin ?? plannedMinutes),
      costPct: costPct(plannedCost, w.budget.salesForecastHt),
    },
  };
}
