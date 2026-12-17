import { sql, type SQL } from "drizzle-orm";

/**
 * Filtres « jour de Paris » qui gardent l'index sur la colonne horodatée (audit OPS-05) : au lieu de convertir chaque
 * ligne (`(col AT TIME ZONE 'Europe/Paris')::date = jour`, qui relit tout l'historique de l'établissement), on compare
 * la colonne aux bornes du jour à Paris, changement d'heure compris. Même résultat, ligne pour ligne.
 */
const start = (day: unknown) => sql`((${day})::date::timestamp AT TIME ZONE 'Europe/Paris')`;
const end = (day: unknown) => sql`(((${day})::date + 1)::timestamp AT TIME ZONE 'Europe/Paris')`;

/** La colonne tombe le jour `day` (AAAA-MM-JJ), heure de Paris. */
export function parisDayIs(col: unknown, day: unknown): SQL {
  return sql`(${col} >= ${start(day)} AND ${col} < ${end(day)})`;
}

/** La colonne tombe entre les jours `from` et `to` inclus, heure de Paris. */
export function parisDayBetween(col: unknown, from: unknown, to: unknown): SQL {
  return sql`(${col} >= ${start(from)} AND ${col} < ${end(to)})`;
}
