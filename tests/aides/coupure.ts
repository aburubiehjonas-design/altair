import pg from "pg";

type Requete = (...args: unknown[]) => unknown;

/**
 * Coupe un geste en plein milieu : la première requête qui correspond échoue, comme si la base s'arrêtait à cet instant
 * (C12-354). Rend le nombre de requêtes refusées, pour vérifier que la coupure a bien eu lieu.
 */
export async function couperSur(requete: RegExp, geste: () => Promise<unknown>): Promise<number> {
  const prototype = pg.Client.prototype as unknown as { query: Requete };
  const origine = prototype.query;
  let coupees = 0;
  prototype.query = function (...args) {
    const premier = args[0] as string | { text?: string } | undefined;
    const texte = (typeof premier === "string" ? premier : premier?.text) ?? "";
    if (coupees || !requete.test(texte)) return origine.apply(this, args);
    coupees++;
    const erreur = new Error("Coupure posée par l'essai");
    const suite = args.find((a) => typeof a === "function") as Requete | undefined;
    if (!suite) return Promise.reject(erreur);
    process.nextTick(suite, erreur);
  };
  try {
    await geste();
  } finally {
    prototype.query = origine;
  }
  return coupees;
}
