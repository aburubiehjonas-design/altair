/**
 * « Et le deuxième ? », « mon troisième plus gros fournisseur » (audit 360°, tour 38) : la réponse classe déjà, elle dit la
 * ligne demandée au lieu de répéter la première. Règle pure : la ligne vient du tableau affiché, jamais d'un nouveau calcul.
 */
import type { Bloc } from "./reponse";

const RANGS: readonly [RegExp, number][] = [
  [/(?<= |^)(?:deuxiemes?|seconde?|2e|2eme)(?= |$)/, 2],
  [/(?<= |^)(?:troisiemes?|3e|3eme)(?= |$)/, 3],
  [/(?<= |^)(?:quatriemes?|4e|4eme)(?= |$)/, 4],
  [/(?<= |^)(?:cinquiemes?|5e|5eme)(?= |$)/, 5],
];
/** « Deuxième trimestre », « deuxième service » : une période ou un lieu, et non un rang. */
const PAS_UN_RANG =
  /(?<= |^)(?:deuxieme|second|seconde|troisieme|quatrieme|\de|\deme) (?:trimestre|semestre|quinzaine|semaine|service|restaurant|etablissement|frigo|jour ferie)(?= |$)/;
/** Les tableaux rangés du premier au dernier. */
const CLASSEMENT = new Set(["Fournisseur", "Produit", "Plat", "Charge"]);

export function direRang(question: string, blocs: Bloc[]): Bloc[] {
  const rang = PAS_UN_RANG.test(question) ? undefined : RANGS.find(([re]) => re.test(question))?.[1];
  const [premier, ...reste] = blocs;
  const t = premier?.tableau;
  if (!rang || !premier || !t || premier.certitude === "absente") return blocs;
  if (!CLASSEMENT.has(t.colonnes[0]!) && premier.titre !== "Meilleures journées") return blocs;
  const ligne = t.lignes[rang - 1];
  const dit = ligne
    ? `N° ${rang} : ${ligne[0]}${t.colonnes[1] === "Quantité" ? ` (quantité : ${ligne[1]})` : `, ${ligne[1]}`}.`
    : `Il n'y a pas de n° ${rang} : la liste n'en compte que ${t.lignes.length}.`;
  return [{ ...premier, texte: `${dit} ${premier.texte}` }, ...reste];
}
