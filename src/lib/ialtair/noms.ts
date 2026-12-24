/**
 * Noms propres mal écrits dans une question d'IA.LTAIR : « Yaniss », « beure », « cremrie ». Un nom n'est repris que s'il est
 * le seul à ressembler, à une faute de frappe près ; la réponse dit alors ce qui a été lu. Sinon, rien n'est deviné.
 */
import { nearWord } from "@/lib/search/pages";
import { normaliser } from "./texte";

const racine = (w: string) => w.replace(/[sx]$/, "");

/** Le seul mot de ces noms qui s'écrit presque comme `mot` ; `null` s'il existe déjà, s'il n'y en a aucun ou plusieurs. */
export function motProche(mot: string, noms: Iterable<string>): string | null {
  if (mot.length < 4 || !/^[a-z]+$/.test(mot)) return null;
  const trouves = new Map<string, string>();
  for (const nom of noms)
    for (const w of normaliser(nom).split(" ")) {
      if (racine(w) === racine(mot)) return null;
      if (w[0] === mot[0] && /^[a-z]+$/.test(w) && nearWord(w, mot)) trouves.set(racine(w), w);
    }
  return trouves.size === 1 ? [...trouves.values()][0]! : null;
}

export interface NomLu {
  ecrit: string;
  lu: string;
}
/** Les mots de `demande` repris sur ces noms ; vide si rien ne ressemble. */
export const nomsProches = (demande: string, noms: readonly string[]): NomLu[] =>
  [...new Set(demande.split(" "))].flatMap((ecrit) => {
    const lu = motProche(ecrit, noms);
    return lu ? [{ ecrit, lu }] : [];
  });

export const remplacer = (texte: string, lus: readonly NomLu[]): string =>
  texte
    .split(" ")
    .map((w) => lus.find((x) => x.ecrit === w)?.lu ?? w)
    .join(" ");

export const phraseLue = ({ ecrit, lu }: NomLu): string => `J'ai lu « ${lu} » là où vous avez écrit « ${ecrit} ».`;
