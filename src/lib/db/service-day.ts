import { sql, type SQL } from "drizzle-orm";
import { HACCP_DAY_CUTOFF_HOUR } from "@/lib/haccp/service-time";

/**
 * Journée HACCP en SQL (audit 360° HACCP, C01-001) : de 4 h à 4 h le lendemain, heure de Paris
 * (`serviceDay`, src/lib/haccp/service-time.ts). Un nettoyage de fermeture coché à 0 h 30 appartient au service de la veille.
 * Sert à savoir ce qui est attendu et fait ; l'heure enregistrée et affichée reste toujours l'heure réelle.
 * Les filtres comparent la colonne à des bornes : l'index sur la colonne horodatée sert (voir paris-day.ts).
 */
const CUT = sql.raw(`interval '${HACCP_DAY_CUTOFF_HOUR} hours'`);
const bound = (day: unknown, plus: 0 | 1) =>
  sql`(((${day})::date + ${sql.raw(String(plus))})::timestamp + ${CUT}) AT TIME ZONE 'Europe/Paris'`;

/** Journée de service (date) d'une colonne horodatée. */
export const serviceDayOf = (col: unknown): SQL => sql`((${col} AT TIME ZONE 'Europe/Paris') - ${CUT})::date`;

/** Heure de service « HH:MM » : 0 h 30 s'écrit « 24:30 », pour rester après 23 h 30 dans la même journée. */
export const serviceTimeOf = (col: unknown): SQL =>
  sql`(CASE WHEN (${col} AT TIME ZONE 'Europe/Paris')::time < time '00:00' + ${CUT}
    THEN (extract(hour from ${col} AT TIME ZONE 'Europe/Paris')::int + 24)::text || to_char(${col} AT TIME ZONE 'Europe/Paris', ':MI')
    ELSE to_char(${col} AT TIME ZONE 'Europe/Paris', 'HH24:MI') END)`;

/** La colonne tombe dans la journée de service `day` (AAAA-MM-JJ). */
export function serviceDayIs(col: unknown, day: unknown): SQL {
  return serviceDayBetween(col, day, day);
}

/** Premier instant de la journée de service `day` (4 h, heure de Paris). */
export const serviceDayStart = (day: unknown): SQL => bound(day, 0);

/** La colonne tombe entre les journées de service `from` et `to` incluses. */
export function serviceDayBetween(col: unknown, from: unknown, to: unknown): SQL {
  return sql`(${col} >= ${bound(from, 0)} AND ${col} < ${bound(to, 1)})`;
}
