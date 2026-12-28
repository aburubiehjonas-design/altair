import { allFor } from "@/lib/db/concurrency";
import { and, eq, isNull, or, inArray, gte, lte, ne } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { expectedShift } from "@/lib/services/team/expected-shifts";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { isActiveOn } from "@/lib/team/hr";
import { weekContract, workRegime } from "@/lib/team/heures-legales";
import { mondayOf, addDays, weekDates } from "@/lib/team/planning";
import { requireEstablishment } from "@/lib/services/core/scope";
import { type ReplacementCandidate, rankReplacements } from "@/lib/team/replacement";
import { PlanningError } from "@/lib/services/team/planning-commun";
import { permitCheck } from "@/lib/services/team/planning-semaine-alertes";
import { semainesAvant } from "@/lib/services/team/planning-semaine-lectures";

/* ── Remplaçant pour un shift (audit RH v0.610, lot 4, v0.633) ─────────── */

/**
 * Collègues à qui donner ce shift, du plus simple au plus risqué (src/lib/team/replacement.ts) : salariés de
 * l'établissement et des autres restaurants de la même société (prêt), sous contrat ce jour-là. Lecture seule ;
 * « Lui donner » passe par moveShift et ses contrôles habituels.
 */
export async function suggestReplacements(ctx: AccessContext, shiftId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  const [shift] = await dbx
    .select()
    .from(schema.shifts)
    .where(and(eq(schema.shifts.organizationId, ctx.organizationId), eq(schema.shifts.id, String(shiftId))));
  if (!shift) throw new PlanningError("Shift introuvable.");
  await requireEstablishment(ctx, shift.establishmentId, dbx);
  const monday = mondayOf(shift.date),
    sunday = addDays(monday, 6);
  const E = schema.establishments;
  const [here] = await dbx.select({ companyId: E.companyId }).from(E).where(eq(E.id, shift.establishmentId));
  const emps = await dbx
    .select({ e: schema.employees, estName: E.name })
    .from(schema.employees)
    .innerJoin(E, eq(E.id, schema.employees.establishmentId))
    .where(
      and(
        eq(schema.employees.organizationId, ctx.organizationId),
        isNull(schema.employees.archivedAt),
        here
          ? or(eq(schema.employees.establishmentId, shift.establishmentId), eq(E.companyId, here.companyId))
          : eq(schema.employees.establishmentId, shift.establishmentId),
      ),
    );
  const ids = emps.map((r) => r.e.id);
  if (!ids.length) return { shift: { id: shift.id, date: shift.date, team: shift.team }, suggestions: [] };
  const AV = schema.employeeAvailabilities;
  const [contracts, weekShifts, absences, avail] = await allFor(dbx, [
    () => dbx.select().from(schema.employeeContracts).where(inArray(schema.employeeContracts.employeeId, ids)),
    () =>
      dbx
        .select()
        .from(schema.shifts)
        .where(
          and(
            eq(schema.shifts.organizationId, ctx.organizationId),
            inArray(schema.shifts.employeeId, ids),
            // Service non fait par un collègue absent un autre jour : ni heures, ni repos à respecter (C02-094).
            expectedShift(),
            gte(schema.shifts.date, addDays(monday, -7)),
            lte(schema.shifts.date, addDays(sunday, 1)),
          ),
        ),
    () =>
      dbx
        .select()
        .from(schema.planningAbsences)
        .where(
          and(
            inArray(schema.planningAbsences.employeeId, ids),
            gte(schema.planningAbsences.date, monday),
            lte(schema.planningAbsences.date, sunday),
          ),
        ),
    () =>
      dbx
        .select()
        .from(AV)
        .where(
          and(eq(AV.organizationId, ctx.organizationId), inArray(AV.employeeId, ids), ne(AV.status, "disponible")),
        ),
  ]);
  // Moyenne de 12 semaines : un collègue déjà au plus haut n'est pas proposé sans le dire (C02-289).
  const previousWeeks = await semainesAvant(ctx, monday, ids, dbx);
  const candidates: ReplacementCandidate[] = [];
  for (const { e, estName } of emps) {
    const c = contracts.find((x) => x.employeeId === e.id && isActiveOn(x, shift.date));
    if (!c) continue;
    candidates.push({
      id: e.id,
      name: `${e.firstName} ${e.lastName}`.trim(),
      team: e.team,
      loanFrom: e.establishmentId === shift.establishmentId ? null : estName,
      opts: {
        regime: workRegime(c),
        birthDate: e.birthDate,
        previousWeeksMinutes: [...previousWeeks(e.id)],
        ...weekContract(weekDates(monday).map((d) => contracts.find((x) => x.employeeId === e.id && isActiveOn(x, d)))),
        workPermitExpiry: permitCheck(e),
        availability: avail.filter((a) => a.employeeId === e.id),
      },
    });
  }
  const suggestions = rankReplacements(
    shift,
    monday,
    candidates,
    weekShifts.filter((s) => s.id !== shift.id),
    absences,
  );
  return { shift: { id: shift.id, date: shift.date, team: shift.team }, suggestions };
}
