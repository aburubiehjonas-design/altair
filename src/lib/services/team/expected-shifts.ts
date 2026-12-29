/**
 * Services attendus (audit 360°, C02-045). Poser une absence laisse le service du jour au planning, le temps de lui trouver
 * un remplaçant. Tant qu'il restait là, ses heures prévues étaient comptées en plus de l'absence (paie, bande d'heures,
 * masse salariale), « Valider la journée » en faisait des heures travaillées, et le salarié malade recevait « Pensez à
 * pointer ». Cette condition, ajoutée aux lectures d'heures, écarte ce service.
 */
import { sql, type SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { schema } from "@/lib/db/pool";
import { sqlInList } from "@/lib/db/value-lists";
import { ABSENT_ALL_DAY_KINDS } from "@/lib/team/planning";

const S = schema.shifts,
  A = schema.planningAbsences,
  C = schema.clockEvents,
  E = schema.employees,
  K = schema.employeeContracts,
  N = schema.planningNotices;
/** Motifs d'absence, constantes du code : écrits dans la requête, et non passés en paramètres. */
const absentKinds = sql.raw(sqlInList([...ABSENT_ALL_DAY_KINDS]));

/**
 * Condition écrite une fois pour toutes (audit vitesse 360°, lot 10) : elle ne dépend de rien, mais ses 52 paramètres étaient
 * remis en forme à chacune des lectures d'heures d'une page. Une valeur variable ne peut pas y entrer.
 */
function fixed(condition: SQL): SQL {
  const q = new PgDialect().sqlToQuery(condition);
  if (q.params.length) throw new Error("Condition variable : à ne pas figer.");
  return sql.raw(q.sql);
}
/** Salarié sorti des effectifs dont le dernier contrat s'est terminé avant ce jour (C02-179). */
const leftBefore = (who: SQL, day: SQL) => sql`exists (select 1 from ${E} gone where gone.id = ${who}
  and gone.archived_at is not null
  and (select max(coalesce(k.end_date, '9999-12-31')) from ${K} k where k.employee_id = gone.id) < ${day})`;
/** Demi-journée d'un pointage d'arrivée, à l'heure de Paris : matin de 5 h à 14 h (dès 3 h le jour même, ouverture), sinon après-midi et soir. */
const clockHalf = sql`case when ((ck.at at time zone 'Europe/Paris')::time >= '05:00'
    or ((ck.at at time zone 'Europe/Paris')::time >= '03:00' and (ck.at at time zone 'Europe/Paris')::date = ck.day))
  and (ck.at at time zone 'Europe/Paris')::time < '14:00' then 'matin' else 'apres_midi' end`;

/**
 * Garde un service sauf s'il n'est ni validé ni pointé et que le salarié est absent pendant tout ce service : absence d'une
 * journée, matin et après-midi absents tous les deux, ou demi-journée qui couvre le service (CA02-10). « Matin » couvre un
 * service commencé avant 14 h et fini à 16 h au plus (le midi) ; « après-midi », un service commencé à 14 h ou plus tard. Un
 * service à cheval (10 h - 19 h) reste compté : `halfAbsent` le signale. Un salarié venu quand même (pointage non annulé)
 * ou un service validé par le responsable compte comme avant.
 *
 * Même règle après un départ (C02-179) : un service resté au planning après la fin du dernier contrat d'un salarié sorti des
 * effectifs n'est pas attendu. Ses heures prévues partaient sinon dans la préparation de la paie. Un CDD terminé sort des
 * effectifs dès le lendemain, même si la personne continue sans que la suite soit saisie : `shiftAfterLeaving` retrouve ces
 * services, signalés en fin de mois, et ils comptent de nouveau dès que le contrat est ajouté.
 */
export const expectedShift = (): SQL => EXPECTED;
const EXPECTED = fixed(
  // Le pointage n'est cherché que les jours d'absence : la base ne relit pas tous les pointages (mesuré sur 33 000 services).
  sql`(${S.validatedAt} is not null
    or (not exists (select 1 from ${A} pa where pa.employee_id = ${S.employeeId} and pa.date = ${S.date}
      and pa.kind in (${absentKinds})
      and (pa.part = 'journee'
        or (pa.part = 'matin' and ${S.startTime} < '14:00' and ${S.endTime} <= '16:00' and ${S.endTime} > ${S.startTime})
        or (pa.part = 'apres_midi' and ${S.startTime} >= '14:00')
        or exists (select 1 from ${A} pb where pb.employee_id = pa.employee_id and pb.date = pa.date
          and pb.part <> pa.part and pb.kind in (${absentKinds})))
      and not exists (select 1 from ${C} ck where ck.employee_id = pa.employee_id and ck.day = pa.date
        and ck.status <> 'annule'
        and (pa.part = 'journee' or (ck.kind = 'in' and ${clockHalf} = pa.part))))
    and (not ${leftBefore(sql`${S.employeeId}`, sql`${S.date}`)}
      or exists (select 1 from ${C} ck where ck.employee_id = ${S.employeeId} and ck.day = ${S.date}
        and ck.status <> 'annule'))))`,
);

/** Service écarté parce que le salarié est parti : ni validé ni pointé, après son dernier contrat (C02-181). */
export const shiftAfterLeaving = (): SQL => AFTER_LEAVING;
const AFTER_LEAVING = fixed(
  sql`(${S.validatedAt} is null and ${leftBefore(sql`${S.employeeId}`, sql`${S.date}`)}
    and not exists (select 1 from ${C} ck where ck.employee_id = ${S.employeeId} and ck.day = ${S.date}
      and ck.status <> 'annule'))`,
);

/**
 * Absence posée pendant l'emploi (C02-180). Un congé resté au planning après le départ partait dans l'export de paie et
 * diminuait le solde de congés à payer au salarié sorti.
 */
export const absenceWhileEmployed = (): SQL => WHILE_EMPLOYED;
const WHILE_EMPLOYED = fixed(
  sql`not ${leftBefore(sql.raw(`"planning_absences"."employee_id"`), sql.raw(`"planning_absences"."date"`))}`,
);

/**
 * Colonnes du service écrites avec le nom de la table : lues dans un `select` sur une seule table, drizzle l'enlève, et
 * « employee_id » désignerait alors l'absence elle-même (toujours vrai).
 */
const COL = {
  who: sql.raw(`"shifts"."employee_id"`),
  day: sql.raw(`"shifts"."date"`),
  from: sql.raw(`"shifts"."start_time"`),
  to: sql.raw(`"shifts"."end_time"`),
  place: sql.raw(`"shifts"."establishment_id"`),
  team: sql.raw(`"shifts"."team"`),
};
/** Le salarié n'est pas attendu au début de ce service : journée, matin (service commencé avant 14 h) ou après-midi (C02-075). */
export function awayAtStart(): SQL<boolean> {
  return sql<boolean>`exists (select 1 from ${A} pa where pa.employee_id = ${COL.who} and pa.date = ${COL.day}
    and pa.kind in (${absentKinds})
    and (pa.part = 'journee' or (pa.part = 'matin' and ${COL.from} < '14:00')
      or (pa.part = 'apres_midi' and ${COL.from} >= '14:00')))`;
}

/**
 * Ce service est-il montré à son salarié ? À lire avec `planning_weeks` joint sur le restaurant et la semaine du service. Même
 * règle que Mon planning (tour 157) : chez lui, l'équipe de sa fiche, ou une semaine déjà reçue avant de changer d'équipe
 * (commis passé serveur en cours de mois) ; en prêt, l'équipe du service.
 */
export function publishedToEmployee(): SQL<boolean> {
  const week = sql.raw(`"planning_weeks"."week_start"`),
    teams = sql.raw(`"planning_weeks"."published_teams"`);
  return sql<boolean>`(${sql.raw(`"planning_weeks"."published_at"`)} is not null and (${teams} is null
    or exists (select 1 from ${E} mine where mine.id = ${COL.who} and mine.establishment_id = ${COL.place}
      and (mine.team = any(${teams}) or exists (select 1 from ${N} told where told.employee_id = mine.id
        and told.establishment_id = ${COL.place} and told.week_start = ${week})))
    or (${COL.team} = any(${teams}) and not exists (select 1 from ${E} mine where mine.id = ${COL.who}
      and mine.establishment_id = ${COL.place}))))`;
}

/** Absence posée qui couvre tout le service, autre qu'une absence injustifiée : « Pas venu » n'est pas une faute (C02-076). */
export function excusedShift(): SQL<boolean> {
  const kinds = sql.join(
    [...ABSENT_ALL_DAY_KINDS].filter((k) => k !== "absence_injustifiee").map((k) => sql`${k}`),
    sql`, `,
  );
  return sql<boolean>`exists (select 1 from ${A} pa where pa.employee_id = ${COL.who} and pa.date = ${COL.day}
    and pa.kind in (${kinds})
    and (pa.part = 'journee'
      or (pa.part = 'matin' and ${COL.from} < '14:00' and ${COL.to} <= '16:00' and ${COL.to} > ${COL.from})
      or (pa.part = 'apres_midi' and ${COL.from} >= '14:00')
      or exists (select 1 from ${A} pb where pb.employee_id = pa.employee_id and pb.date = pa.date
        and pb.part <> pa.part and pb.kind in (${kinds}))))`;
}

/**
 * Service non validé à cheval sur les deux demi-journées (commencé avant 14 h, fini après 16 h) un jour d'absence d'une
 * demi-journée : ses heures sont à vérifier à la main (CA02-10).
 */
export const halfAbsent = (): SQL => HALF_ABSENT;
const HALF_ABSENT = fixed(
  sql`(${S.validatedAt} is null and ${S.startTime} < '14:00'
    and (${S.endTime} > '16:00' or ${S.endTime} <= ${S.startTime})
    and exists (select 1 from ${A} pa where pa.employee_id = ${S.employeeId} and pa.date = ${S.date}
      and pa.part <> 'journee' and pa.kind in (${absentKinds})))`,
);
