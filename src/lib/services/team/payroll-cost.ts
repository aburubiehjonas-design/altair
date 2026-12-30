/**
 * Masse salariale chargée estimée (v0.82, docs/regles/FINANCIAL_RULES.md §16) : lecture des heures (shifts, semaines publiées,
 * pointages), des contrats et des paramètres versionnés par établissement (coefficient de charges patronales, seuil
 * d'alerte). Le calcul est fait par le moteur pur `computePayrollEstimate` ; ce n'est ni la paie ni la comptabilité.
 */
import { typedNumber } from "@/lib/format/nombre-saisi";
import { LectureGardee, empreinteDe } from "@/lib/cache/empreinte";
import { debutDuCourant, morceaux } from "@/lib/cache/morceaux";
import { allFor } from "@/lib/db/concurrency";
import { and, asc, desc, eq, gt, gte, inArray, like, lte, sql } from "drizzle-orm";
import { cache } from "react";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import {
  D,
  detectPayrollOverlap,
  isPayrollCharge,
  payrollInjectable,
  type ChargeRateVersion,
  type ExpenseForDedup,
  type PayrollBonusInput,
  type PayrollDayInput,
  type PayrollNotes,
  type PayrollOverlap,
  type Period,
} from "@/lib/finance";
import { addDays, mondayOf } from "@/lib/team/planning";
import { expenseInputsForDedup } from "@/lib/services/finance/expenses";
import { writeAudit } from "@/lib/services/core/audit";
import { unSeulGeste } from "@/lib/services/core/double-geste";
import { requireEstablishment } from "@/lib/services/core/scope";
import { assertPeriodOpen, closedMonthsIn, monthBounds as monthBoundsOf } from "@/lib/services/finance/period-guard";
import { monthLabel } from "@/lib/finance/fixed-charges";
import { BOOKS_CHARGE_RATE_NOTE, chargeRateFromBooks, type BooksPayrollMonth } from "@/lib/finance/books-payroll";
import { objectifEnVigueur } from "@/lib/finance/planning-objectives";
import { DomainError } from "@/lib/errors";
import { isCalendarDay } from "@/lib/format/date-heure";
import { motifSaisi } from "@/lib/format/motif";

import { parcourir } from "@/lib/web/souffleur";
import { lireCoutPaie } from "@/lib/services/team/payroll-cost-lectures";
import { assembler } from "@/lib/services/team/payroll-cost-morceaux";
import { tauxParJour } from "@/lib/services/team/payroll-cost-taux";
import { heuresRetenues, repasValides } from "@/lib/services/team/payroll-cost-heures";

export class PayrollParametersError extends DomainError {}

export interface PayrollCostInputs {
  days: PayrollDayInput[];
  versions: ChargeRateVersion[];
  notes: PayrollNotes[];
  employeeNames: Record<string, string>;
  /** Primes brutes saisies sur la période (FIN-011), ajoutées à la masse salariale estimée. */
  bonuses: PayrollBonusInput[];
  /** Jours des semaines entières qui touchent la période, hors période : seuils des heures supplémentaires seulement. */
  contextDays: PayrollDayInput[];
  /** Congés payés posés dans ces mêmes semaines : comptés dans le seuil des heures supplémentaires (C02-001). */
  leaveDays: { employeeId: string; date: string; part: string }[];
  /** Heures validées ou pointées des mêmes salariés hors des établissements demandés : seuils seulement (C19-021). */
  siblingDays: PayrollDayInput[];
  /** Société de chaque établissement de l'organisation. */
  companyOf: Record<string, string>;
}

const fullName = (e: { firstName: string; lastName: string; birthName: string }) =>
  `${e.firstName} ${e.lastName || e.birthName}`.trim();

/**
 * Entrées du moteur pour des établissements et une fenêtre. Interne aux services : l'appelant a déjà vérifié la permission
 * et le périmètre d'établissements (comme `queryPurchaseLines`). Chaque requête filtre l'organisation et les établissements.
 * Les heures sont rattachées à l'établissement du shift ou du pointage, pas au rattachement actuel du salarié.
 */
export async function payrollCostInputs(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB = defaultDb,
): Promise<PayrollCostInputs> {
  // Test de charge 20 restaurants (vitesse lot 2) : une page qui demande deux fois la même période (Bénéfice, Mon argent)
  // ne relit les pointages et shifts qu'une fois par affichage. Base par défaut seulement (jamais une transaction).
  if (dbx !== defaultDb) return payrollCostInputsUncached(ctx, establishmentIds, period, dbx);
  return payrollCostInputsMemo(
    ctx.organizationId,
    ctx.userId,
    [...establishmentIds].sort().join(","),
    period.from,
    period.to,
    ctx,
  );
}

const payrollCostInputsMemo = cache(
  (_org: string, _user: string, ests: string, from: string, to: string, ctx: AccessContext) =>
    payrollCostInputsByParts(ctx, ests ? ests.split(",") : [], { from, to }),
);

/**
 * Passé et semaines en cours gardés à part (vitesse, tour 93) : chaque pointage faisait relire les heures de toute l'année.
 * La coupure tombe un lundi : heures supplémentaires, semaines entières et priorité entre établissements ne regardent jamais
 * plus loin que la semaine, donc chaque morceau se calcule seul et l'estimation est la même.
 */
async function payrollCostInputsByParts(ctx: AccessContext, establishmentIds: string[], period: Period) {
  const periodes = morceaux(period, mondayOf(debutDuCourant()));
  const [passe, suite] = await Promise.all(periodes.map((p) => payrollCostInputsKept(ctx, establishmentIds, p)));
  return suite ? assembler(passe!, suite, periodes[0]!.to) : passe!;
}

const KEPT_INPUTS = new LectureGardee<PayrollCostInputs>((v) => v.days.length + v.siblingDays.length);

/** Une période n'est relue que si l'une de ses tables a changé (audit vitesse 360°, lot 6). */
async function payrollCostInputsKept(ctx: AccessContext, establishmentIds: string[], period: Period) {
  const load = () => payrollCostInputsUncached(ctx, establishmentIds, period);
  if (!establishmentIds.length) return load();
  const org = ctx.organizationId,
    jours = wholeWeeks(period);
  return KEPT_INPUTS.lire(
    `${org}|${establishmentIds.join(",")}|${period.from}|${period.to}`,
    // Toutes les tables lues par `payrollCostInputsUncached`, sur toute l'organisation (les heures faites ailleurs comptent).
    () =>
      empreinteDe(defaultDb, [
        { suivie: "shifts", org, jours },
        { suivie: "clock_events", org, jours },
        { suivie: "planning_absences", org, jours },
        ...[
          schema.planningWeeks,
          schema.payrollParameters,
          schema.payrollBonuses,
          schema.employeeContracts,
          schema.employees,
          schema.establishments,
        ].map((table) => ({ table, where: eq(table.organizationId, org) })),
      ]),
    load,
  );
}

/** Semaines entières (lundi → dimanche) qui touchent la période. */
const wholeWeeks = (period: Period): Period => ({
  from: mondayOf(period.from),
  to: addDays(mondayOf(period.to), 6),
});
/** Rien à valoriser : aucun établissement, ou un calcul qui ne regarde pas les salaires. */
export const AUCUN_SALAIRE: PayrollCostInputs = {
  days: [],
  versions: [],
  notes: [],
  employeeNames: {},
  bonuses: [],
  contextDays: [],
  leaveDays: [],
  siblingDays: [],
  companyOf: {},
};

async function payrollCostInputsUncached(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB = defaultDb,
): Promise<PayrollCostInputs> {
  if (!establishmentIds.length) return AUCUN_SALAIRE;
  const inPeriod = (d: string) => d >= period.from && d <= period.to;
  // Semaines entières (lundi → dimanche) qui touchent la période : une semaine coupée par la fin du mois garde ses heures
  // supplémentaires (FIN-011) ; les jours hors période ne sont jamais chiffrés.
  const wide = wholeWeeks(period);
  const { bonuses, params, people, leaveDays, companies, ...lignes } = await lireCoutPaie(
    ctx,
    establishmentIds,
    period,
    wide,
    dbx,
  );
  const { payOn, noLeaveOn } = tauxParJour(lignes.contracts);
  const { chosen, siblingDays } = await heuresRetenues(lignes);
  const { meals, unvaluedMeals } = repasValides({ shifts: lignes.shifts, params }, inPeriod);

  const days: PayrollDayInput[] = [],
    contextDays: PayrollDayInput[] = [];
  const notes = new Map<string, PayrollNotes>();
  await parcourir(chosen, ({ g, h, supersededMinutes }) => {
    if (inPeriod(g.day)) {
      const n = notes.get(g.est) ?? { establishmentId: g.est, draftMinutes: 0, pendingClock: 0, supersededMinutes: 0 };
      n.draftMinutes += h.draftMinutes;
      n.pendingClock += h.pendingClock;
      n.supersededMinutes = (n.supersededMinutes ?? 0) + supersededMinutes;
      notes.set(g.est, n);
    }
    if (!h.method || h.minutes <= 0) return;
    (inPeriod(g.day) ? days : contextDays).push({
      establishmentId: g.est,
      employeeId: g.emp,
      date: g.day,
      minutes: h.minutes,
      method: h.method,
      // Contrat en vigueur ce jour-là (avenant : la version la plus récente qui couvre le jour).
      ...payOn(g.emp, g.day),
    });
  });
  return {
    days,
    versions: params.map((v) => ({
      establishmentId: v.establishmentId,
      effectiveFrom: v.effectiveFrom,
      employerChargePct: v.employerChargePct,
      sourceNote: v.sourceNote,
    })),
    notes: [...new Set([...notes.keys(), ...unvaluedMeals.keys()])].map((est) => ({
      ...(notes.get(est) ?? { establishmentId: est, draftMinutes: 0, pendingClock: 0 }),
      unvaluedMeals: unvaluedMeals.get(est) ?? 0,
    })),
    employeeNames: Object.fromEntries(people.map((x) => [x.id, fullName(x)])),
    contextDays,
    leaveDays,
    siblingDays,
    companyOf: Object.fromEntries(companies.map((x) => [x.id, x.companyId])),
    bonuses: [
      ...bonuses.map((x): PayrollBonusInput => ({
        establishmentId: x.establishmentId,
        employeeId: x.employeeId,
        date: x.date,
        amountGross: String(x.amountGross),
        kind: "prime",
        noLeave: noLeaveOn(x.employeeId, x.date),
      })),
      ...meals,
    ],
  };
}

/**
 * Versions des paramètres d'un établissement, la plus récente d'abord.
 * Mêmes droits que le suivi de la masse salariale : « finance.view » ou « team.sensitive » (rôle RH, dont la page plantait).
 */
export async function getPayrollParameters(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  // Même règle que getPayrollTracking : le rôle RH (« team.sensitive ») lit RH › Masse salariale sans la Finance.
  if (!hasPermission(ctx, "team.sensitive")) assertPermission(ctx, "finance.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const p = schema.payrollParameters;
  return dbx
    .select({
      id: p.id,
      establishmentId: p.establishmentId,
      effectiveFrom: p.effectiveFrom,
      employerChargePct: p.employerChargePct,
      laborAlertPct: p.laborAlertPct,
      sourceNote: p.sourceNote,
      minProductivityHt: p.minProductivityHt,
      mealValue: p.mealValue,
      clearedObjectives: p.clearedObjectives,
      createdAt: p.createdAt,
      author: schema.users.displayName,
    })
    .from(p)
    .innerJoin(schema.users, eq(schema.users.id, p.createdBy))
    .where(and(eq(p.organizationId, ctx.organizationId), eq(p.establishmentId, establishmentId)))
    .orderBy(desc(p.effectiveFrom));
}

const pctField = (label: string) =>
  z
    .string()
    .trim()
    .optional()
    .nullable()
    .transform((v) => (v ? typedNumber(v, "%") : null))
    .refine(
      (v) => v === null || (/^\d{1,3}(\.\d{1,2})?$/.test(v) && new D(v).lte(100)),
      `${label} : pourcentage entre 0 et 100 (ex. 42 ou 42,5)`,
    );

export const payrollParametersSchema = z
  .object({
    establishmentId: z.string().uuid("Établissement obligatoire"),
    effectiveFrom: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Date incomplète : choisissez le jour, le mois et l'année.")
      .refine(isCalendarDay, "Date incomplète : choisissez le jour, le mois et l'année."),
    employerChargePct: pctField("Coefficient de charges patronales"),
    laborAlertPct: pctField("Seuil d'alerte"),
    sourceNote: z
      .string()
      .trim()
      .max(300, "Note : 300 caractères au plus")
      .optional()
      .nullable()
      .transform((v) => v || null),
    minProductivityHt: z
      .string()
      .trim()
      .optional()
      .nullable()
      .transform((v) => (v ? typedNumber(v, "€/h") : null))
      .refine(
        (v) => v === null || (/^\d{1,8}(\.\d{1,2})?$/.test(v) && new D(v).gt(0)),
        "Productivité minimale : montant positif en € HT par heure (ex. 60)",
      ),
    mealValue: z
      .string()
      .trim()
      .optional()
      .nullable()
      .transform((v) => (v ? typedNumber(v) : null))
      .refine((v) => v === null || /^\d{1,4}(\.\d{1,4})?$/.test(v), "Valeur du repas : montant en € (ex. 4,22)"),
  })
  .refine(
    (v) =>
      v.employerChargePct !== null || v.laborAlertPct !== null || v.minProductivityHt !== null || v.mealValue !== null,
    {
      message: "Renseignez au moins le coefficient, le seuil d'alerte, la productivité minimale ou la valeur du repas.",
      path: ["employerChargePct"],
    },
  );

/**
 * Garde des mois clos pour les paramètres de masse salariale (audit d'architecture ARC-32, v0.620) : une version datée
 * `effectiveFrom` s'applique jusqu'à la version suivante (ou sans fin). La créer, la modifier ou la supprimer change le coût
 * employeur de toute cette plage : refusé si elle touche un mois clôturé (Finance › Clôtures), comme un contrat.
 */
async function assertParametersRangeOpen(
  dbx: DB,
  ctx: AccessContext,
  establishmentId: string,
  effectiveFrom: string,
): Promise<void> {
  const p = schema.payrollParameters;
  const [next] = await dbx
    .select({ d: p.effectiveFrom })
    .from(p)
    .where(
      and(
        eq(p.organizationId, ctx.organizationId),
        eq(p.establishmentId, establishmentId),
        gt(p.effectiveFrom, effectiveFrom),
      ),
    )
    .orderBy(asc(p.effectiveFrom))
    .limit(1);
  const to = next ? addDays(next.d, -1) : "9999-12-31";
  await assertPeriodOpen(
    dbx,
    ctx.organizationId,
    establishmentId,
    { from: effectiveFrom, to },
    (m) =>
      new PayrollParametersError(
        `${m} Ces paramètres s'appliquent à partir du ${effectiveFrom.split("-").reverse().join("/")} : choisissez une date d'effet après le mois clôturé.`,
      ),
  );
}

/**
 * Enregistre une version (une par date d'effet et par établissement : la même date met la version à jour, un champ vide
 * y garde sa valeur). Un champ vide dans une nouvelle version reprend la valeur de la version précédente (coefficient :
 * `chargeRateAt` ; seuil : `laborAlertThresholds`).
 * Droit « budget.manage » (direction, comptable : ceux qui fixent les objectifs). Audit `payroll.parameters.save`.
 */
export async function savePayrollParameters(
  ctx: AccessContext,
  input: z.input<typeof payrollParametersSchema>,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "budget.manage");
  const data = payrollParametersSchema.parse(input);
  await requireEstablishment(ctx, data.establishmentId, dbx);
  const p = schema.payrollParameters;
  return dbx.transaction(async (tx) => {
    // Deux objectifs changés en même temps : l'un après l'autre, chacun relit la version de l'autre (C07-091).
    await unSeulGeste(tx, `objectifs:${data.establishmentId}`);
    await assertParametersRangeOpen(tx, ctx, data.establishmentId, data.effectiveFrom);
    const [before] = await tx
      .select()
      .from(p)
      .where(
        and(
          eq(p.organizationId, ctx.organizationId),
          eq(p.establishmentId, data.establishmentId),
          eq(p.effectiveFrom, data.effectiveFrom),
        ),
      );
    // Même date d'effet : un champ laissé vide garde la valeur de la version (pour l'effacer, supprimer la version).
    // Un objectif retiré à cette date le reste, sauf s'il est fixé ici.
    const values = {
      clearedObjectives: (before?.clearedObjectives ?? []).filter(
        (k) => !(k === "laborAlertPct" && data.laborAlertPct) && !(k === "minProductivityHt" && data.minProductivityHt),
      ),
      employerChargePct: data.employerChargePct ?? before?.employerChargePct ?? null,
      laborAlertPct: data.laborAlertPct ?? before?.laborAlertPct ?? null,
      sourceNote: data.sourceNote ?? before?.sourceNote ?? null,
      minProductivityHt: data.minProductivityHt ?? before?.minProductivityHt ?? null,
      mealValue: data.mealValue ?? before?.mealValue ?? null,
    };
    const [after] = before
      ? await tx
          .update(p)
          .set({ ...values, createdBy: ctx.userId })
          .where(eq(p.id, before.id))
          .returning()
      : await tx
          .insert(p)
          .values({
            ...values,
            organizationId: ctx.organizationId,
            establishmentId: data.establishmentId,
            effectiveFrom: data.effectiveFrom,
            createdBy: ctx.userId,
          })
          .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "payroll.parameters.save",
      entityType: "payroll_parameters",
      entityId: after!.id,
      before: before ?? null,
      after,
    });
    return after!;
  });
}

/** Supprime une version (motif obligatoire, audit `payroll.parameters.delete`). */
export async function deletePayrollParameterVersion(
  ctx: AccessContext,
  input: { id: string; reason: string },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "budget.manage");
  const reason = motifSaisi(input.reason);
  if (reason.length < 3) throw new PayrollParametersError("Un motif est obligatoire.");
  if (!z.string().uuid().safeParse(input.id).success)
    throw new PayrollParametersError("Version introuvable.", { code: "introuvable" });
  const p = schema.payrollParameters;
  const [before] = await dbx
    .select()
    .from(p)
    .where(and(eq(p.id, input.id), eq(p.organizationId, ctx.organizationId)));
  if (!before) throw new PayrollParametersError("Version introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, before.establishmentId, dbx);
  await dbx.transaction(async (tx) => {
    await assertParametersRangeOpen(tx, ctx, before.establishmentId, before.effectiveFrom);
    await tx.delete(p).where(and(eq(p.id, input.id), eq(p.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "payroll.parameters.delete",
      entityType: "payroll_parameters",
      entityId: input.id,
      before,
      after: { reason: reason.slice(0, 300) },
    });
  });
}

/**
 * Seuils d'alerte masse salariale / CA (FIN-PAYROLL-004) : `labor_alert_pct` de la version la plus récente en vigueur
 * aujourd'hui qui en renseigne un (une version qui ne porte que le coefficient ne l'efface pas), sinon
 * l'objectif labor cost du budget du mois. Aucun seuil inventé : un établissement sans l'un ni l'autre n'a pas d'alerte.
 * Interne : l'appelant a vérifié « finance.view » et le périmètre.
 */
export async function laborAlertThresholds(
  ctx: AccessContext,
  establishmentIds: string[],
  today: string,
  dbx: DB = defaultDb,
): Promise<Map<string, { pct: string; source: "parametre" | "budget" }>> {
  const out = new Map<string, { pct: string; source: "parametre" | "budget" }>();
  if (!establishmentIds.length) return out;
  const p = schema.payrollParameters,
    b = schema.monthlyBudgets;
  const [params, budgets] = await allFor(dbx, [
    () =>
      dbx
        .select()
        .from(p)
        .where(
          and(
            eq(p.organizationId, ctx.organizationId),
            inArray(p.establishmentId, establishmentIds),
            lte(p.effectiveFrom, today),
          ),
        )
        .orderBy(desc(p.effectiveFrom)),
    () =>
      dbx
        .select()
        .from(b)
        .where(
          and(
            eq(b.organizationId, ctx.organizationId),
            inArray(b.establishmentId, establishmentIds),
            eq(b.month, `${today.slice(0, 7)}-01`),
          ),
        ),
  ]);
  for (const id of establishmentIds) {
    const seuil = objectifEnVigueur(
      params.filter((x) => x.establishmentId === id),
      "laborAlertPct",
    );
    if (seuil) {
      out.set(id, { pct: seuil, source: "parametre" });
      continue;
    }
    const bud = budgets.find((x) => x.establishmentId === id);
    if (bud?.laborCostPct) out.set(id, { pct: bud.laborCostPct, source: "budget" });
  }
  return out;
}

/**
 * Recoupements entre les charges « salaires et cotisations » et la masse salariale estimée (page Charges, FIN-PAYROLL-003).
 * Seules les dates des journées estimées servent : aucun taux ni montant de salaire n'est renvoyé (droit « expenses.view »).
 */
export async function payrollOverlapFlags(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB = defaultDb,
): Promise<Map<string, PayrollOverlap>> {
  assertPermission(ctx, "expenses.view");
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const [expenses, inputs] = await allFor(dbx, [
    () => expenseInputsForDedup(ctx, establishmentIds, period, dbx),
    () => payrollCostInputs(ctx, establishmentIds, period, dbx),
  ]);
  const charges: ExpenseForDedup[] = expenses.filter(isPayrollCharge);
  return new Map(
    detectPayrollOverlap(charges, inputs.days, period, payrollInjectable(inputs.days, inputs.versions)).overlaps.map(
      (o) => [o.expenseId, o],
    ),
  );
}

/** Coefficients lus chez l'ancienne société Pennylane : retirés des mois ouverts, gardés dans les mois clôturés (C07-215). */
async function oublierCoefficientAncien(
  organizationId: string,
  establishmentId: string,
  depuis: Date,
  userId: string | null,
  dbx: DB,
): Promise<boolean> {
  const [p, A] = [schema.payrollParameters, schema.auditLog];
  const [relu] = await dbx
    .select({ id: A.id })
    .from(A)
    .where(
      and(
        eq(A.organizationId, organizationId),
        inArray(A.action, ["payroll.parameters.auto_pennylane", "payroll.parameters.auto_pennylane_erased"]),
        sql`${A.after}->>'establishmentId' = ${establishmentId}`,
        gt(A.createdAt, depuis),
      ),
    )
    .limit(1);
  if (relu) return false;
  const closed = await closedMonthsIn(dbx, organizationId, establishmentId, "2000-01-01", "9999-12-31");
  const open = closed.length ? addDays(monthBoundsOf(closed[closed.length - 1]!).to, 1) : "2000-01-01";
  return dbx.transaction(async (tx) => {
    const gone = await tx
      .update(p)
      .set({ employerChargePct: null, sourceNote: null })
      .where(
        and(
          eq(p.organizationId, organizationId),
          eq(p.establishmentId, establishmentId),
          gte(p.effectiveFrom, open),
          like(p.sourceNote, `${BOOKS_CHARGE_RATE_NOTE}%`),
        ),
      )
      .returning({ from: p.effectiveFrom });
    if (!gone.length) return false;
    await writeAudit(tx, {
      organizationId,
      userId,
      action: "payroll.parameters.auto_pennylane_erased",
      entityType: "payroll_parameters",
      entityId: establishmentId,
      after: { establishmentId, from: gone.map((g) => g.from) },
    });
    return true;
  });
}

/**
 * Coefficient de charges patronales tiré de la balance du comptable (audit « chiffres complets », 20/12/2026), appelé après
 * chaque lecture de Pennylane. Rien n'est saisi par le restaurant :
 * - un coefficient saisi à la main (version dont la note n'est pas celle d'ALTAIR) l'emporte toujours : rien n'est écrit ;
 * - sinon ALTAIR enregistre le coefficient calculé (charges sociales ÷ salaires des 3 derniers mois finis), une seule fois
 *   par valeur : première version datée après le dernier mois clôturé (ou du 01/01/2000), puis une nouvelle version au
 *   1er du mois en cours quand le rapport change ;
 * - autre société Pennylane reliée (`depuis`, C07-215) : le coefficient de l'ancienne quitte tous les mois ouverts, même si
 *   la nouvelle n'a pas encore de paie à lire ; il restait sinon appliqué aux mois passés sans rien en dire ;
 * - un mois clôturé n'est jamais touché. Audit « payroll.parameters.auto_pennylane ». Interne (appel du connecteur).
 */
export async function syncChargeRateFromBooks(
  organizationId: string,
  establishmentId: string,
  books: Readonly<Record<string, BooksPayrollMonth | null>>,
  by: { userId: string | null },
  today: string,
  dbx: DB = defaultDb,
  { depuis = null }: { depuis?: Date | null } = {},
): Promise<{ saved: string | null; reason: string | null }> {
  const r = chargeRateFromBooks(books, today);
  const repart = !!depuis && (await oublierCoefficientAncien(organizationId, establishmentId, depuis, by.userId, dbx));
  if (r.pct === null) return { saved: null, reason: r.reason };
  const p = schema.payrollParameters;
  const versions = await dbx
    .select()
    .from(p)
    .where(and(eq(p.organizationId, organizationId), eq(p.establishmentId, establishmentId)))
    .orderBy(desc(p.effectiveFrom));
  const auto = (v: (typeof versions)[number]) => (v.sourceNote ?? "").startsWith(BOOKS_CHARGE_RATE_NOTE);
  if (versions.some((v) => v.employerChargePct !== null && !auto(v)))
    return { saved: null, reason: "Coefficient saisi par le restaurant : il est gardé." };
  const current = versions.find((v) => v.employerChargePct !== null);
  if (current && new D(current.employerChargePct!).eq(r.pct)) return { saved: null, reason: null };
  // Auteur : la personne qui lance la lecture, sinon le propriétaire du compte (lecture automatique).
  let author = by.userId;
  if (!author) {
    const [o] = await dbx
      .select({ u: schema.memberships.userId })
      .from(schema.memberships)
      .where(and(eq(schema.memberships.organizationId, organizationId), eq(schema.memberships.role, "owner")))
      .limit(1);
    author = o?.u ?? null;
  }
  if (!author) return { saved: null, reason: "Aucun propriétaire du compte pour signer la version." };
  const closed = await closedMonthsIn(dbx, organizationId, establishmentId, "2000-01-01", "9999-12-31");
  const afterClosed = closed.length ? addDays(monthBoundsOf(closed[closed.length - 1]!).to, 1) : null;
  let from = current && !repart ? `${today.slice(0, 7)}-01` : "2000-01-01";
  if (afterClosed && afterClosed > from) from = afterClosed;
  const note = `${BOOKS_CHARGE_RATE_NOTE} : charges sociales ÷ salaires (${r.months.map(monthLabel).join(", ")}), à valider par l'expert-comptable.`;
  return dbx.transaction(async (tx) => {
    const [same] = await tx
      .select()
      .from(p)
      .where(
        and(eq(p.organizationId, organizationId), eq(p.establishmentId, establishmentId), eq(p.effectiveFrom, from)),
      );
    if (same && same.employerChargePct !== null && !auto(same))
      return { saved: null, reason: "Coefficient saisi gardé." };
    const [after] = same
      ? await tx.update(p).set({ employerChargePct: r.pct, sourceNote: note }).where(eq(p.id, same.id)).returning()
      : await tx
          .insert(p)
          .values({
            organizationId,
            establishmentId,
            effectiveFrom: from,
            employerChargePct: r.pct,
            sourceNote: note,
            createdBy: author,
          })
          .returning();
    await writeAudit(tx, {
      organizationId,
      userId: by.userId,
      action: "payroll.parameters.auto_pennylane",
      entityType: "payroll_parameters",
      entityId: after!.id,
      before: same ?? null,
      after,
    });
    return { saved: r.pct, reason: null };
  });
}
