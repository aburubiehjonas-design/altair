/**
 * AltairPDF : description d'un PDF écrite par qpdf (`--json=2`), relue (chantier 20, tour 45). Règle pure.
 *
 * qpdf recopie les nombres tels que le PDF les écrit : « 5. », « -1. », « +.5 » ou « 00.5 », permis dans un PDF, ne le sont
 * pas en JSON. Un document ordinaire d'un vieux logiciel était alors refusé par tous les outils comme « illisible ».
 */
import { compteur, parMorceaux, remplacerMotif, type Morceaux } from "@/lib/files/par-morceaux";

/** Une valeur par ligne : `"clé": 5.,` ou `5.`. Un texte, toujours entre guillemets, n'est jamais touché. */
const NUMBER = /^( *(?:"(?:[^"\\]|\\.)*": )?)([+-]?)(\d*)(?:\.(\d*))?(,?)$/gm;

/** Morceau par morceau : `replace` garde en mémoire tous les nombres trouvés avant d'en changer un seul. */
function* readable(text: string): Morceaux<string> {
  return yield* remplacerMotif(text, NUMBER, compteur(), ([line, before, sign, whole, part, end]) => {
    if (!whole && !part) return line;
    return `${before}${sign === "-" ? "-" : ""}${whole!.replace(/^0+(?=\d)/, "") || "0"}${part ? `.${part}` : ""}${end}`;
  });
}

/** Erreur de `JSON.parse` si ce n'est pas une description complète. */
export async function parseQpdfJson<T>(stdout: Buffer): Promise<T> {
  const text = stdout.toString("utf8");
  try {
    return JSON.parse(text) as T;
  } catch {
    return JSON.parse(await parMorceaux(readable(text))) as T;
  }
}
