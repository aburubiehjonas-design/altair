import { sql, type AnyColumn, type SQL } from "drizzle-orm";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * `colonne = ANY($1::uuid[])` (v0.666, page Commander) : la liste part en UNE valeur liée, au lieu d'une valeur par identifiant
 * comme `inArray`. Avec ~900 produits, chaque requête construisait et envoyait 900 paramètres (temps processeur de l'application).
 * Même résultat que `inArray` ; une liste vide ne garde aucune ligne. Réservé aux identifiants (refus d'une valeur qui n'en est pas un).
 */
export function anyUuid(col: AnyColumn | SQL, ids: readonly string[]): SQL {
  for (const id of ids) if (!UUID.test(id)) throw new Error("anyUuid : identifiant invalide");
  return sql`${col} = ANY(${`{${ids.join(",")}}`}::uuid[])`;
}
