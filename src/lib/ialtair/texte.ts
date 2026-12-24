/**
 * Lecture d'une question tapée (IA.LTAIR, v0.907) : règles pures, sans service d'IA.
 * Tout est comparé sans accents, sans majuscules et sans ponctuation ; une faute de frappe sur un mot connu est corrigée.
 */
import { nearWord } from "@/lib/search/pages";

/** Longueur maximale d'une question. */
export const QUESTION_MAX = 500;

const ABREGES: Record<string, string> = {
  auj: "aujourd hui",
  ajd: "aujourd hui",
  aujourdhui: "aujourd hui",
  sem: "semaine",
  resto: "restaurant",
  cb: "carte bancaire",
  qd: "quand",
  pr: "pour",
  tx: "taux",
  koi: "quoi",
  kel: "quel",
  kelle: "quelle",
  kels: "quels",
  ki: "qui",
  "2main": "demain",
  dmain: "demain",
  dier: "d hier",
  jai: "j ai",
  jveux: "je veux",
  jvoudrais: "je voudrais",
  cmb: "combien",
  cbien: "combien",
  bcp: "beaucoup",
  chifre: "chiffre",
};

/** « Où en est l'œuf ? » → « ou en est l oeuf ». Les séparateurs des dates (15/11) et des nombres (12,5) sont gardés. */
export function normaliser(v: string): string {
  return (
    v
      .slice(0, QUESTION_MAX)
      .replace(/œ/gi, "oe")
      .replace(/æ/gi, "ae")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      // « Le plat le + vendu » : le signe remplace le mot. Un calcul (« 5 + 3 ») garde le sien.
      .replace(/(?<=\b(?:le|la|les|de|en) ?)\+(?= ?[a-z])/g, " plus ")
      .replace(/\bc\.\s?a\.?(?=\W|$)/g, "ca")
      .replace(/(\d)[\s\u202f\u00a0](?=\d{3}(?!\d))/g, "$1")
      .replace(/(\d)([.,/])(?=\d)/g, (_m, a: string, sep: string) => `${a}${sep === "/" ? "/" : ","}`)
      .replace(/[^a-z0-9/,%€]+/g, " ")
      .replace(/,(?!\d)/g, " ")
      .replace(/(^|[^\d])[/,]+/g, "$1 ")
      .replace(/\/(?!\d)/g, " ")
      .split(" ")
      .filter(Boolean)
      .map((w) => (Object.hasOwn(ABREGES, w) ? ABREGES[w]! : w))
      .join(" ")
      .replace(/(?<= |^)carte bancaire(?= (?:j|on|je|de|d|tu|ca|il|nous|coute|reste) )/, "combien")
  );
}

const FORMES = ["s", "x", "e", "es", "r", "z", "nt"] as const;

/**
 * Corrige les mots inconnus de 6 lettres et plus qui ressemblent à un seul mot du vocabulaire (« tresorrie », « semiane »).
 * Deux candidats différents : le mot est laissé tel quel, jamais deviné.
 */
export function corriger(
  texte: string,
  vocabulaire: ReadonlySet<string>,
  justes: ReadonlySet<string> = new Set(),
): string {
  return texte
    .split(" ")
    .map((w) => {
      if (w.length < 6 || !/^[a-z]+$/.test(w) || vocabulaire.has(w) || justes.has(w)) return w;
      // Autre forme d'un mot connu (pluriel, verbe conjugué) : juste tel quel.
      if (FORMES.some((f) => vocabulaire.has(w + f) || (w.endsWith(f) && vocabulaire.has(w.slice(0, -f.length)))))
        return w;
      let found: string | null = null;
      for (const v of vocabulaire) {
        // La première lettre est presque toujours juste : sans elle, « Camille » deviendrait « famille ».
        if (v.length < 5 || v[0] !== w[0] || !nearWord(w, v)) continue;
        if (found && found !== v && !(found.startsWith(v) || v.startsWith(found))) return w;
        found ??= v;
      }
      return found ?? w;
    })
    .join(" ");
}

export const majuscule = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
