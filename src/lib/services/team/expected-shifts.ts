/**
 * Services attendus (audit 360°, C02-045). Poser une absence laisse le service du jour au planning, le temps de lui trouver
 * un remplaçant. Tant qu'il restait là, ses heures prévues étaient comptées en plus de l'absence (paie, bande d'heures,
 * masse salariale), « Valider la journée » en faisait des heures travaillées, et le salarié malade recevait « Pensez à
 * pointer ». Cette condition, ajoutée aux lectures d'heures, écarte ce service.
 */
import { sql, type SQL } from "drizzle-orm";
import { schema } from "@/lib/db/pool";
import { ABSENT_ALL_DAY_KINDS } from "@/lib/team/planning";

/**
 * Garde un service sauf s'il n'est ni validé ni pointé et que le salarié est absent toute la journée. Un salarié venu quand
 * même (pointage non annulé) ou un service validé par le responsable compte comme avant.
 */
export function expectedShift(): SQL {
  const S = schema.shifts,
    A = schema.planningAbsences,
    C = schema.clockEvents;
  const kinds = sql.join(
    [...ABSENT_ALL_DAY_KINDS].map((k) => sql`${k}`),
    sql`, `,
  );
  // Le pointage n'est cherché que les jours d'absence : la base ne relit pas tous les pointages (mesuré sur 33 000 services).
  return sql`(${S.validatedAt} is not null
    or not exists (select 1 from ${A} pa where pa.employee_id = ${S.employeeId} and pa.date = ${S.date}
      and pa.part = 'journee' and pa.kind in (${kinds})
      and not exists (select 1 from ${C} ck where ck.employee_id = pa.employee_id and ck.day = pa.date
        and ck.status <> 'annule')))`;
}
