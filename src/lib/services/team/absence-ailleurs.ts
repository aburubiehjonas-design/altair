/**
 * Salarié prêté, absence posée ou retirée par son restaurant (tour 209). Seul ce responsable peut la saisir ; celui du restaurant
 * où il était attendu ne l'apprenait qu'en rouvrant son planning. Il reçoit les services à confier, jamais le motif.
 */
import { and, asc, eq, gte, inArray, ne } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { aLieu } from "@/lib/format/lieu";
import { jourParis } from "@/lib/format/date-heure";
import { nightDays } from "@/lib/notify/priority";
import { membersWith } from "@/lib/services/core/notification-commun";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { expectedShift } from "@/lib/services/team/expected-shifts";
import { plannedText } from "@/lib/team/absence-overlap";
import { mondayOf } from "@/lib/team/planning";

type Employee = Pick<typeof schema.employees.$inferSelect, "id" | "establishmentId" | "firstName" | "lastName">;
type Tx = Parameters<typeof dispatchNotification>[0];

/** Services encore attendus de lui dans les autres restaurants, ces jours-là, à partir d'aujourd'hui. */
export async function expectedElsewhere(tx: Pick<DB, "select">, organizationId: string, e: Employee, days: string[]) {
  const S = schema.shifts,
    ahead = days.filter((d) => d >= jourParis());
  if (!ahead.length) return [];
  return tx
    .select({
      id: S.id,
      est: S.establishmentId,
      place: schema.establishments.name,
      date: S.date,
      startTime: S.startTime,
      endTime: S.endTime,
    })
    .from(S)
    .innerJoin(schema.establishments, eq(schema.establishments.id, S.establishmentId))
    .where(
      and(
        eq(S.organizationId, organizationId),
        eq(S.employeeId, e.id),
        ne(S.establishmentId, e.establishmentId),
        inArray(S.date, ahead),
        gte(S.date, ahead[0]!),
        expectedShift(),
      ),
    )
    .orderBy(asc(S.date), asc(S.startTime));
}
type Elsewhere = Awaited<ReturnType<typeof expectedElsewhere>>;

/** Compare avant et après la saisie : reposer la même absence ne sonne pas une seconde fois. */
export async function tellHosts(tx: Tx, ctx: AccessContext, e: Employee, days: string[], before: Elsewhere) {
  const after = await expectedElsewhere(tx, ctx.organizationId, e, days);
  const missing = (from: Elsewhere, there: Elsewhere) => from.filter((s) => !there.some((x) => x.id === s.id));
  const who = `${e.firstName} ${e.lastName.toUpperCase()}`;
  for (const [rows, lost] of [
    [missing(before, after), true],
    [missing(after, before), false],
  ] as const)
    for (const est of new Set(rows.map((s) => s.est))) {
      const here = rows.filter((s) => s.est === est);
      const managers = await membersWith(tx, ctx.organizationId, "team.manage", est, ctx.userId);
      if (!managers.length) continue;
      const list = plannedText(here.map(({ date, startTime, endTime }) => ({ date, startTime, endTime })));
      await dispatchNotification(tx, ctx.organizationId, managers, {
        category: "absences",
        kind: lost ? "pret_absent" : "pret_disponible",
        title: `${lost ? "À remplacer" : "De nouveau disponible"} ${aLieu(here[0]!.place)} : ${who}`,
        body: lost
          ? `Son restaurant a posé une absence. À confier à quelqu'un d'autre : ${list}.`
          : `Son restaurant a retiré l'absence : ${list}. Si vous avez trouvé quelqu'un d'autre, vérifiez votre planning.`,
        href: `/planning?e=${est}&semaine=${mondayOf(here[0]!.date)}`,
        establishmentId: est,
        emailSansTelephone: true,
        // Attendu ce soir ou demain : l'alerte n'attend pas 7 h.
        nightOk: here.some((s) => nightDays(new Date()).includes(s.date)),
      });
    }
}
