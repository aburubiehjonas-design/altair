/**
 * Planning proposé automatiquement (TEAM-AUTO-001, src/lib/team/auto-planning.ts) : lecture « team.view » pour la proposition,
 * « team.manage » pour l'ajouter. Les shifts ajoutés restent en brouillon (la semaine n'est jamais publiée ici) ; chaque
 * shift créé est audité. Ventes du jour : ventes budgétées saisies au planning, sinon prévision corrigée du calendrier
 * (droit « finance.view »), sinon heures habituelles.
 */
import { allFor } from "@/lib/db/concurrency";
import { and, asc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext, canReadResult } from "@/lib/auth/permissions";
import { D } from "@/lib/finance";
import { objectifEnVigueur } from "@/lib/finance/planning-objectives";
import { isActiveOn } from "@/lib/team/hr";
import { weekContract, workRegime } from "@/lib/team/heures-legales";
import { addDays, mondayOf, weekDates } from "@/lib/team/planning";
import { permitCheck } from "@/lib/services/team/planning-semaine-alertes";
import { semainesAvant } from "@/lib/services/team/planning-semaine-lectures";
import { AUTO_HISTORY_WEEKS, proposePlanning, type AutoPlanningResult } from "@/lib/team/auto-planning";
import { revenueBasis } from "@/lib/team/auto-planning-habitudes";
import { todayParis } from "@/lib/web/scope";
import { calendarForecast } from "@/lib/services/finance/forecast-calendar";
import { requireEstablishment } from "@/lib/services/core/scope";
import { expectedShift } from "@/lib/services/team/expected-shifts";
import { writeAudit } from "@/lib/services/core/audit";
import { assertPeriodOpen } from "@/lib/services/finance/period-guard";
import { DomainError } from "@/lib/errors";
import { isCalendarDay } from "@/lib/format/date-heure";

export class AutoPlanningError extends DomainError {}
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date incomplète : choisissez le jour, le mois et l'année.")
  .refine(isCalendarDay, "Date incomplète : choisissez le jour, le mois et l'année.");

export type AutoPlanningProposal = AutoPlanningResult & {
  monday: string;
  source: Record<string, "budget" | "prevision" | "aucune">;
};

export async function autoPlanningProposal(
  ctx: AccessContext,
  establishmentId: string,
  anyDate: string,
  dbx: DB = defaultDb,
  today: string = todayParis(),
): Promise<AutoPlanningProposal> {
  assertPermission(ctx, "team.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const monday = mondayOf(isoDate.parse(anyDate)),
    sunday = addDays(monday, 6),
    days = weekDates(monday);
  const histFrom = addDays(monday, -7 * AUTO_HISTORY_WEEKS),
    histTo = addDays(monday, -1);
  const org = ctx.organizationId;
  const S = schema.shifts;
  const [history, existing, previousDay, employees, dayBudgets, params] = await allFor(dbx, [
    () =>
      dbx
        .select()
        .from(S)
        .where(
          and(
            eq(S.organizationId, org),
            eq(S.establishmentId, establishmentId),
            // Service d'une personne absente : ni une habitude, ni un besoin couvert, il reste à remplacer (C02-093).
            expectedShift(),
            gte(S.date, histFrom),
            lte(S.date, histTo),
          ),
        )
        // Toujours dans le même ordre : la proposition ajoutée est recalculée, elle doit être celle qui est affichée.
        .orderBy(asc(S.date), asc(S.startTime), asc(S.id)),
    () =>
      dbx
        .select()
        .from(S)
        .where(
          and(
            eq(S.organizationId, org),
            eq(S.establishmentId, establishmentId),
            expectedShift(),
            gte(S.date, monday),
            lte(S.date, sunday),
          ),
        )
        .orderBy(asc(S.date), asc(S.startTime), asc(S.id)),
    () =>
      dbx
        .select()
        .from(S)
        .where(and(eq(S.organizationId, org), expectedShift(), eq(S.date, addDays(monday, -1)))),
    () =>
      dbx
        .select()
        .from(schema.employees)
        .where(
          and(
            eq(schema.employees.organizationId, org),
            eq(schema.employees.establishmentId, establishmentId),
            sql`${schema.employees.archivedAt} is null`,
          ),
        )
        .orderBy(asc(schema.employees.id)),
    () =>
      dbx
        .select()
        .from(schema.planningDayBudgets)
        .where(
          and(
            eq(schema.planningDayBudgets.organizationId, org),
            eq(schema.planningDayBudgets.establishmentId, establishmentId),
            gte(schema.planningDayBudgets.date, monday),
            lte(schema.planningDayBudgets.date, sunday),
          ),
        ),
    () =>
      dbx
        .select()
        .from(schema.payrollParameters)
        .where(
          and(
            eq(schema.payrollParameters.organizationId, org),
            eq(schema.payrollParameters.establishmentId, establishmentId),
            lte(schema.payrollParameters.effectiveFrom, sunday),
          ),
        )
        .orderBy(sql`${schema.payrollParameters.effectiveFrom} desc`),
  ]);
  const empIds = employees.map((e) => e.id);
  const [contracts, absences, otherShifts, availability, nextDay] = empIds.length
    ? await allFor(dbx, [
        () =>
          dbx
            .select()
            .from(schema.employeeContracts)
            .where(
              and(
                eq(schema.employeeContracts.organizationId, org),
                inArray(schema.employeeContracts.employeeId, empIds),
              ),
            ),
        () =>
          dbx
            .select()
            .from(schema.planningAbsences)
            .where(
              and(
                inArray(schema.planningAbsences.employeeId, empIds),
                gte(schema.planningAbsences.date, monday),
                lte(schema.planningAbsences.date, sunday),
              ),
            ),
        // Shifts des mêmes salariés dans un autre établissement (aucun chevauchement possible).
        () =>
          dbx
            .select()
            .from(S)
            .where(
              and(
                eq(S.organizationId, org),
                inArray(S.employeeId, empIds),
                expectedShift(),
                gte(S.date, addDays(monday, -1)),
                lte(S.date, sunday),
                sql`${S.establishmentId} <> ${establishmentId}`,
              ),
            ),
        () =>
          dbx
            .select()
            .from(schema.employeeAvailabilities)
            .where(
              and(
                eq(schema.employeeAvailabilities.organizationId, org),
                inArray(schema.employeeAvailabilities.employeeId, empIds),
              ),
            ),
        () =>
          dbx
            .select()
            .from(S)
            .where(
              and(
                eq(S.organizationId, org),
                inArray(S.employeeId, empIds),
                expectedShift(),
                eq(S.date, addDays(sunday, 1)),
              ),
            ),
      ])
    : [[], [], [], [], []];

  // Moyenne de 12 semaines : la proposition ne la fait pas dépasser (C02-289).
  const previousWeeks = await semainesAvant(ctx, monday, empIds, dbx);

  // Ventes prévues : budget saisi > prévision corrigée du calendrier > rien.
  const source: Record<string, "budget" | "prevision" | "aucune"> = {};
  const sales = new Map<string, string>();
  for (const b of dayBudgets) {
    sales.set(b.date, new D(b.salesHt).toFixed(2));
    source[b.date] = "budget";
  }
  const labels = new Map<string, string[]>();
  const closed = new Set<string>();
  const canForecast = canReadResult(ctx);
  const soldByDay = new Map<string, string>();
  if (canForecast) {
    const f = await calendarForecast(ctx, [establishmentId], { from: monday, to: sunday }, dbx, today);
    for (const d of f.days) {
      labels.set(d.date, d.labels);
      if (d.closed) closed.add(d.date);
      if (!sales.has(d.date) && d.revenue.value !== null) {
        sales.set(d.date, d.revenue.value);
        source[d.date] = "prevision";
      }
    }
  }
  if (hasPermission(ctx, "sales.view")) {
    const se = schema.salesEntries;
    const rows = await dbx
      .select({ day: se.businessDate, ht: sql<string>`sum(${se.amountHt})::text` })
      .from(se)
      .where(
        and(
          eq(se.organizationId, org),
          eq(se.establishmentId, establishmentId),
          gte(se.businessDate, histFrom),
          lte(se.businessDate, histTo),
        ),
      )
      .groupBy(se.businessDate);
    for (const r of rows) soldByDay.set(r.day, r.ht);
  }
  for (const d of days) source[d] ??= "aucune";
  const weeksWithShifts = new Set(history.map((s) => mondayOf(s.date))).size;
  const basis = revenueBasis(history, soldByDay, AUTO_HISTORY_WEEKS / 2);
  const minProd = objectifEnVigueur(params, "minProductivityHt");

  const result = await proposePlanning({
    monday,
    days: days.map((d) => ({
      date: d,
      forecastHt: sales.get(d) ?? null,
      closed: closed.has(d),
      labels: labels.get(d) ?? [],
    })),
    targetProductivityHt: minProd,
    today,
    historyRevenueHt: basis?.revenueHt ?? null,
    historyRevenueMinutes: basis?.minutes ?? null,
    history: history.map((s) => ({
      employeeId: s.employeeId,
      team: s.team,
      date: s.date,
      startTime: s.startTime,
      endTime: s.endTime,
      breakMinutes: s.breakMinutes,
      tag: s.tag,
    })),
    historyWeeks: weeksWithShifts,
    employees: employees
      .filter((e) => !e.planningHidden)
      .map((e) => {
        const own = contracts.filter((c) => c.employeeId === e.id);
        const activeDays = days.filter((d) => own.some((c) => isActiveOn(c, d)));
        const c = own
          .filter((k) => activeDays.some((d) => isActiveOn(k, d)))
          .sort((a, b) => (a.startDate < b.startDate ? -1 : 1))
          .at(-1);
        const contractMinutes = c?.weeklyHours ? Number(new D(c.weeklyHours).times(60).toFixed(0)) : null;
        return {
          id: e.id,
          name: `${e.firstName} ${e.lastName}`.trim(),
          team: e.team,
          activeDays,
          contractMinutes,
          checks: {
            regime: workRegime(c),
            birthDate: e.birthDate,
            previousWeeksMinutes: [...previousWeeks(e.id)],
            ...weekContract(days.map((d) => own.find((k) => isActiveOn(k, d)))),
            workPermitExpiry: permitCheck(e),
            availability: availability.filter((a) => a.employeeId === e.id),
          },
        };
      }),
    existing,
    elsewhere: otherShifts.filter((s) => s.date >= monday),
    nextDay,
    previousDay: [...previousDay, ...otherShifts.filter((s) => s.date < monday)],
    absences: absences.map((a) => ({ employeeId: a.employeeId, date: a.date, kind: a.kind, part: a.part })),
  });
  if (!canForecast)
    result.warnings.unshift(
      "Votre rôle ne voit pas les prévisions de CA : la proposition suit les ventes budgétées saisies au planning, sinon les heures habituelles.",
    );
  return { ...result, monday, source };
}

/**
 * Ajoute au planning (en brouillon) les shifts proposés choisis, recalculés au moment de l'ajout : une proposition périmée
 * (planning modifié entre-temps) ne peut pas créer de chevauchement. Retourne le nombre de shifts créés.
 */
export async function applyAutoPlanning(
  ctx: AccessContext,
  establishmentId: string,
  anyDate: string,
  keys: string[] | "all",
  dbx: DB = defaultDb,
  today: string = todayParis(),
) {
  assertPermission(ctx, "team.manage");
  // Audit ChatGPT PEO-16 (v0.564) : un seul ajout à la fois par établissement ; la proposition est recalculée à l'intérieur
  // du verrou, donc un second clic simultané voit les shifts du premier et ne crée ni doublon ni chevauchement.
  return dbx.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`auto-planning:${establishmentId}`}))`);
    const p = await autoPlanningProposal(ctx, establishmentId, anyDate, tx, today);
    const chosen = keys === "all" ? p.shifts : p.shifts.filter((s) => keys.includes(s.key));
    // Une personne ou un horaire a changé depuis l'affichage : rien d'ajouté en silence, ni à une autre personne (C12-205).
    if (keys !== "all" && chosen.length < new Set(keys).size)
      throw new AutoPlanningError(
        "La proposition a changé depuis l'affichage : rechargez la page, puis choisissez de nouveau.",
      );
    if (!chosen.length)
      throw new AutoPlanningError(
        keys === "all"
          ? "Aucun shift à ajouter : le planning couvre déjà le besoin."
          : "Cochez au moins un shift à ajouter.",
      );
    const days = chosen.map((s) => s.date).sort();
    await assertPeriodOpen(
      tx,
      ctx.organizationId,
      establishmentId,
      { from: days[0]!, to: days[days.length - 1]! },
      (m) => new AutoPlanningError(m),
    );
    let n = 0;
    // Par paquets (C10-117) : une semaine sans planning peut proposer des centaines de shifts, écrits avant un par un.
    for (let i = 0; i < chosen.length; i += 500) {
      const rows = await tx
        .insert(schema.shifts)
        .values(
          chosen.slice(i, i + 500).map((s) => ({
            organizationId: ctx.organizationId,
            establishmentId,
            employeeId: s.employeeId,
            team: s.team,
            date: s.date,
            startTime: s.startTime,
            endTime: s.endTime,
            breakMinutes: s.breakMinutes,
            tag: s.tag,
            note: "Proposé par ALTAIR d'après les prévisions",
            createdBy: ctx.userId,
          })),
        )
        .returning();
      for (const row of rows)
        await writeAudit(tx, {
          organizationId: ctx.organizationId,
          userId: ctx.userId,
          action: "shift.create",
          entityType: "shift",
          entityId: row.id,
          after: { ...row, origin: "planning_auto" },
        });
      n += rows.length;
    }
    await tx
      .update(schema.planningWeeks)
      .set({ changedAt: new Date() })
      .where(
        and(
          eq(schema.planningWeeks.establishmentId, establishmentId),
          eq(schema.planningWeeks.weekStart, p.monday),
          sql`${schema.planningWeeks.publishedAt} is not null`,
        ),
      );
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "planning.auto_apply",
      entityType: "establishment",
      entityId: establishmentId,
      after: { monday: p.monday, shifts: n },
    });
    return { created: n, unassigned: chosen.filter((s) => !s.employeeId).length };
  });
}
