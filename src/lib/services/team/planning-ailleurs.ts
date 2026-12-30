/**
 * Ce que l'écran du planning doit savoir d'une personne en dehors de la semaine affichée (tour 244) : ses shifts dans les autres
 * restaurants, ceux de la veille et du lendemain, et les absences de qui peut être prêté. Avant, la ligne disait « Ailleurs 4 h »
 * sans le jour : on planifiait par-dessus, et l'alerte n'arrivait qu'après l'enregistrement.
 */
import { and, eq, gte, inArray, lte, ne, or } from "drizzle-orm";
import { allFor } from "@/lib/db/concurrency";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission, canAccessEstablishment } from "@/lib/auth/permissions";
import { requireEstablishment } from "@/lib/services/core/scope";
import { expectedShift } from "@/lib/services/team/expected-shifts";
import { withVisibleKinds } from "@/lib/team/absence-privacy";
import { addDays, mondayOf } from "@/lib/team/planning";
import type { ShiftAilleurs } from "@/lib/team/controle-saisie";

export async function shiftsAilleurs(
  ctx: AccessContext,
  establishmentId: string,
  anyDate: string,
  who: { rows: readonly string[]; loanable: readonly string[] },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const monday = mondayOf(anyDate),
    sunday = addDays(monday, 6);
  const S = schema.shifts,
    E = schema.establishments,
    A = schema.planningAbsences;
  const ids = [...who.rows, ...who.loanable];
  const [rows, absences] = await allFor(dbx, [
    async () =>
      ids.length
        ? dbx
            .select({
              id: S.id,
              employeeId: S.employeeId,
              establishmentId: S.establishmentId,
              place: E.name,
              date: S.date,
              startTime: S.startTime,
              endTime: S.endTime,
            })
            .from(S)
            .innerJoin(E, eq(E.id, S.establishmentId))
            .where(
              and(
                eq(S.organizationId, ctx.organizationId),
                inArray(S.employeeId, ids),
                gte(S.date, addDays(monday, -1)),
                lte(S.date, addDays(sunday, 1)),
                or(ne(S.establishmentId, establishmentId), inArray(S.date, [addDays(monday, -1), addDays(sunday, 1)])),
                expectedShift(),
              ),
            )
            .orderBy(S.date, S.startTime)
        : [],
    async () =>
      who.loanable.length
        ? dbx
            .select()
            .from(A)
            .where(
              and(
                eq(A.organizationId, ctx.organizationId),
                inArray(A.employeeId, [...who.loanable]),
                gte(A.date, monday),
                lte(A.date, sunday),
              ),
            )
        : [],
  ]);
  return {
    shifts: rows.map((x): ShiftAilleurs => {
      const base = { id: x.id, employeeId: x.employeeId!, date: x.date };
      // Son propre restaurant, la veille ou le lendemain de la semaine : seul le repos est concerné, aucun lieu à dire.
      if (x.establishmentId === establishmentId) return { ...base, startTime: x.startTime, endTime: x.endTime };
      // Restaurant hors du périmètre du compte : le jour seulement, jamais le lieu ni les horaires.
      if (!canAccessEstablishment(ctx, x.establishmentId)) return { ...base, away: true };
      return { ...base, startTime: x.startTime, endTime: x.endTime, away: true, place: x.place };
    }),
    absences: withVisibleKinds(ctx, absences).map((a) => ({
      employeeId: a.employeeId,
      date: a.date,
      kind: a.kind,
      part: a.part,
    })),
  };
}
