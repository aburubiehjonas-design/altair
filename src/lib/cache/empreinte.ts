/**
 * Lecture gardée en mémoire tant que ses lignes n'ont pas changé (audit vitesse 360°, chantier 10, lot 6). Bénéfice, Mon
 * argent et le Pré-bilan relisaient à chaque ouverture une année de shifts, de pointages et d'achats. L'empreinte (nombre de
 * lignes et somme des `xmin`, le numéro de transaction que PostgreSQL change à chaque ajout ou modification) est relue à
 * CHAQUE demande : une ligne ajoutée, modifiée ou supprimée la change, et la lecture est refaite. Aucune durée de validité,
 * donc aucun chiffre ancien. L'empreinte doit couvrir TOUTES les tables lues par `load`, et `key` tout ce qui filtre.
 *
 * Jamais dans une transaction : deux modifications y portent le même numéro. Le résultat est partagé entre les pages : il
 * est figé (`Object.freeze` sur les tableaux et leurs lignes), un appelant ne peut pas le modifier.
 */
import { and, sql, type SQL } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import type { DB } from "@/lib/db/pool";

export class LectureGardee<V extends object> {
  private readonly map = new Map<string, { print: string; value: V; weight: number }>();
  private total = 0;
  /** `poids` : nombre de lignes d'un résultat ; au-delà de `max` lignes gardées, les plus anciennement servies sortent. */
  constructor(
    private readonly poids: (v: V) => number,
    private readonly max: number,
  ) {}

  async lire(key: string, empreinte: () => Promise<string>, load: () => Promise<V>): Promise<V> {
    // Lue AVANT les données : un changement entre les deux sera vu à la demande suivante.
    const print = await empreinte();
    const hit = this.map.get(key);
    if (hit?.print === print) {
      this.map.delete(key);
      this.map.set(key, hit);
      return hit.value;
    }
    const value = figer(await load());
    this.retirer(key);
    const weight = this.poids(value) + 1;
    this.map.set(key, { print, value, weight });
    this.total += weight;
    for (const k of this.map.keys()) {
      if (this.total <= this.max) break;
      this.retirer(k);
    }
    return value;
  }

  get size(): number {
    return this.map.size;
  }

  private retirer(key: string) {
    this.total -= this.map.get(key)?.weight ?? 0;
    this.map.delete(key);
  }
}

/** Fige le résultat, ses tableaux et leurs lignes (trois niveaux : assez pour des lignes à plat). */
function figer<V>(v: V, depth = 0): V {
  if (!v || typeof v !== "object" || depth > 2) return v;
  for (const x of Object.values(v)) figer(x, depth + 1);
  return Object.freeze(v);
}

/** Empreinte de plusieurs lectures en une seule requête. */
export async function empreinteDe(dbx: DB, sources: readonly { table: PgTable; where: SQL | undefined }[]) {
  const parts = sources.map(
    ({ table, where }) =>
      sql`(select count(*) || ':' || coalesce(sum(${table}.xmin::text::bigint), 0) from ${table} where ${and(where)})`,
  );
  const r = await dbx.execute<{ print: string }>(sql`select ${sql.join(parts, sql` || '|' || `)} as print`);
  return r.rows[0]!.print;
}
