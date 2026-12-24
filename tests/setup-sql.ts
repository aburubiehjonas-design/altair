/**
 * Garde-fou des sous-requêtes Drizzle (audit 360°, chantier 12, C12-016). Dans un champ de `.select()` sur une seule table,
 * une colonne écrite directement dans sql`…` perd le nom de sa table. Une sous-requête corrélée se compare alors à
 * elle-même, sans erreur : "customer_id" = "customer_id" est toujours vrai, r.equipment_id = "id" toujours faux. Deux
 * chiffres affichés étaient faux ainsi. Toute requête de ce genre fait échouer le test qui la lance.
 * Correction : `${sql`${T.id}`}` à la place de `${T.id}` (un fragment imbriqué garde "table"."colonne").
 */
import pg from "pg";

const SEULE = `(?<![\\w."])"(\\w+)"`;
const ELLE_MEME = new RegExp(`${SEULE}\\s*=\\s*"\\1"(?![."])`);
const ID_SEUL = /(?:"\w+"|\b\w+)\."?\w+_id"?\s*=\s*"id"(?![."])/;

/** Morceau fautif d'une requête, ou null. */
export function comparaisonMuette(texte: string): string | null {
  return (ELLE_MEME.exec(texte) ?? ID_SEUL.exec(texte))?.[0] ?? null;
}

const g = globalThis as { __altairSqlVerifie?: boolean };
if (!g.__altairSqlVerifie) {
  g.__altairSqlVerifie = true;
  const original = pg.Client.prototype.query as (...a: unknown[]) => unknown;
  pg.Client.prototype.query = function (this: pg.Client, ...a: unknown[]) {
    const q = a[0];
    const texte = typeof q === "string" ? q : ((q as { text?: unknown } | null)?.text ?? "");
    const faute = typeof texte === "string" ? comparaisonMuette(texte) : null;
    if (faute) throw new Error(`Sous-requête comparée à elle-même (${faute}) : voir tests/setup-sql.ts.`);
    return original.apply(this, a);
  } as typeof pg.Client.prototype.query;
}
