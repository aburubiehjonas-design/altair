import pg from "pg";

/**
 * Lignes rendues à l'envers quand la lecture ne précise pas d'ordre (C12-346). PostgreSQL ne promet aucun ordre sans
 * ORDER BY : un index ajouté, une ligne réécrite ou un nettoyage de table le change. Ce qui diffère entre les deux sens
 * dépendait du hasard.
 *
 * `aLEnvers(lecture)` pour un essai ; toute la suite d'un coup : `scripts/essais-ordre-inverse.sh`.
 */
let actif = process.env.ALTAIR_ORDRE_INVERSE === "1";

type Resultat = { rows?: unknown[] } | undefined;
type Requete = (...args: unknown[]) => unknown;
const prototype = pg.Client.prototype as unknown as { query: Requete; ordreInverse?: true };

/** La requête précise-t-elle l'ordre de ses lignes ? Textes, commentaires et sous-requêtes ne comptent pas. */
export function sansOrdre(texte: string): boolean {
  let nu = texte
    .replace(/--[^\n]*/g, " ")
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/'(?:[^']|'')*'/g, "''");
  for (let avant = ""; avant !== nu;) {
    avant = nu;
    nu = nu.replace(/\([^()]*\)/g, " ");
  }
  return /^\s*(select|with)\b/i.test(texte) && !/\border\s+by\b/i.test(nu);
}

function retourner<T>(texte: string | undefined, resultat: T): T {
  const rows = (resultat as Resultat)?.rows;
  if (actif && texte && rows && rows.length > 1 && sansOrdre(texte)) rows.reverse();
  return resultat;
}

if (!prototype.ordreInverse) {
  prototype.ordreInverse = true;
  const origine = prototype.query;
  prototype.query = function (...args) {
    const premier = args[0] as string | { text?: string } | undefined;
    const texte = typeof premier === "string" ? premier : premier?.text;
    const i = args.findIndex((a) => typeof a === "function");
    if (i >= 0) {
      const suite = args[i] as Requete;
      args[i] = (e: unknown, r: unknown) => suite(e, retourner(texte, r));
      return origine.apply(this, args);
    }
    const r = origine.apply(this, args);
    return r instanceof Promise ? r.then((x: unknown) => retourner(texte, x)) : r;
  };
}

export async function aLEnvers<T>(lecture: () => Promise<T>): Promise<T> {
  const avant = actif;
  actif = true;
  try {
    return await lecture();
  } finally {
    actif = avant;
  }
}
