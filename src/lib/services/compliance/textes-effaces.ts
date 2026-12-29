/**
 * Vide les textes d'une personne anonymisée selon la liste de `src/lib/privacy/textes-libres.ts` (C12-358).
 * Fonctions appelées dans la transaction de l'effacement : droits et organisation déjà vérifiés, journal écrit par l'appelant.
 */
import { sql, type SQL } from "drizzle-orm";
import type { DB } from "@/lib/db/pool";
import { colonnesAVider, type SortTable } from "@/lib/privacy/textes-libres";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

/** `ou` : condition en plus de l'organisation (les lignes de la personne) ; `aussi` : autres colonnes à poser. */
export async function viderTextesTx(
  tx: Pick<Tx, "execute">,
  org: string,
  table: string,
  sort: SortTable,
  ou: SQL,
  aussi: SQL[] = [],
): Promise<void> {
  const cols = colonnesAVider(sort).map(({ colonne, mot, si }) => {
    const c = sql.identifier(colonne);
    const rempli = si ? sql`${c} IS NOT NULL AND ${sql.raw(si)}` : sql`${c} IS NOT NULL`;
    return {
      rempli,
      pose: mot === null && !si ? sql`${c} = NULL` : sql`${c} = CASE WHEN ${rempli} THEN ${mot} ELSE ${c} END`,
    };
  });
  if (!cols.length) return;
  // Une ligne sans aucun texte n'est pas réécrite : les plannings de plusieurs années restent tranquilles.
  await tx.execute(sql`UPDATE ${sql.identifier(table)} SET ${sql.join([...cols.map((c) => c.pose), ...aussi], sql`, `)}
    WHERE organization_id = ${org} AND ${ou} AND (${sql.join(
      cols.map((c) => sql`(${c.rempli})`),
      sql` OR `,
    )})`);
}

/** Toutes les tables rattachées à ces fiches : lignes effacées ou textes vidés. `sauf` : tables que l'appelant traite lui-même. */
export async function effacerTextesTx(
  tx: Pick<Tx, "execute">,
  org: string,
  sorts: Record<string, SortTable>,
  lien: "employee_id" | "customer_id",
  ids: SQL,
  sauf: readonly string[] = [],
): Promise<void> {
  const aLui = sql`${sql.identifier(lien)} IN (${ids})`;
  // Repas du personnel : registre « ajout seul », levé seulement dans cette transaction, comme pour les pointages.
  await tx.execute(sql`SELECT set_config('altair.purge_organization', ${org}, true)`);
  for (const [table, sort] of Object.entries(sorts)) {
    if (sauf.includes(table)) continue;
    if (sort === "efface")
      await tx.execute(sql`DELETE FROM ${sql.identifier(table)} WHERE organization_id = ${org} AND ${aLui}`);
    else await viderTextesTx(tx, org, table, sort, aLui);
  }
  await tx.execute(sql`SELECT set_config('altair.purge_organization', '', true)`);
}
