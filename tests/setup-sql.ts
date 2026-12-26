/**
 * Garde-fou des sous-requêtes Drizzle (audit 360°, chantier 12, C12-016). Dans un champ de `.select()` sur une seule table,
 * une colonne écrite directement dans sql`…` perd le nom de sa table. Une sous-requête corrélée se compare alors à
 * elle-même, sans erreur : "customer_id" = "customer_id" est toujours vrai, r.equipment_id = "id" toujours faux. Deux
 * chiffres affichés étaient faux ainsi. Toute requête de ce genre fait échouer le test qui la lance.
 * Correction : `${sql`${T.id}`}` à la place de `${T.id}` (un fragment imbriqué garde "table"."colonne").
 * Même panne avec le nom complet (C13-196) : une sous-requête qui relit la table du dehors sans la renommer écrit
 * "organizations"."id" = "organizations"."id", et une société suspendue passait. Correction : renommer la table
 * (`FROM ${O} soc WHERE soc.id = …`), comme `organisationOuverte`.
 */
import pg from "pg";

/**
 * Second garde-fou (tour 7, C12-031) : une transaction n'a qu'une connexion. Deux requêtes lancées ensemble s'y mettent en
 * file ; le pilote pg 9 le refusera. Le test échoue ici, avec la pile qui montre où. Correction : `allFor` ou `mapLimit`
 * (src/lib/db/concurrency.ts) à la place de `Promise.all`.
 */
interface Occupe {
  _activeQuery?: unknown;
  _queryQueue?: unknown[];
}

const SEULE = `(?<![\\w."])"(\\w+)"`;
const ELLE_MEME = new RegExp(`${SEULE}\\s*=\\s*"\\1"(?![."])`);
const ELLE_MEME_NOMMEE = /(?<![\w."])("\w+"|\w+)\.("?\w+"?)\s*=\s*\1\.\2(?![\w".]|\s*[-+*/|])/;
const ID_SEUL = /(?:"\w+"|\b\w+)\."?\w+_id"?\s*=\s*"id"(?![."])/;

/** Morceau fautif d'une requête, ou null. */
export function comparaisonMuette(texte: string): string | null {
  return (ELLE_MEME.exec(texte) ?? ELLE_MEME_NOMMEE.exec(texte) ?? ID_SEUL.exec(texte))?.[0] ?? null;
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
    const c = this as unknown as Occupe;
    // L'annulation passe toujours : refusée elle aussi, elle laisserait la transaction ouverte et le test bloqué.
    if ((c._activeQuery || c._queryQueue?.length) && !/^\s*rollback/i.test(String(texte)))
      throw new Error(
        "Requête lancée pendant une autre sur la même connexion : allFor ou mapLimit (tests/setup-sql.ts).",
      );
    return original.apply(this, a);
  } as typeof pg.Client.prototype.query;
}
