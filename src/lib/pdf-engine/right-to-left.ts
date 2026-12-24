/**
 * Arabe et hébreu : Poppler donne la place des mots avec leurs lettres dans l'ordre où elles se voient, de gauche à
 * droite, donc à l'envers de la lecture. Ces règles remettent mots et lettres dans l'ordre où ils s'écrivent. Pures.
 */
import type { PlacedWord } from "./rows";

const RTL = /[\u0590-\u065F\u066A-\u06EF\u06FA-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFE]/u;
/** Lettres d'une écriture de gauche à droite : elles arrêtent la suite de mots à remettre en ordre. */
const LTR = /(?!\p{Script=Arabic}|\p{Script=Hebrew})\p{L}/u;
/** Formes d'affichage (« ﬁ », lettres arabes liées) : à écrire comme au clavier, sinon une recherche ne les trouve pas. */
const FORMS = /[\uFB00-\uFDFF\uFE70-\uFEFC]+/gu;

export const isRtl = (text: string) => RTL.test(text) && !LTR.test(text);

/** Lettres d'un mot remises dans l'ordre ; les chiffres, eux, se lisent toujours de gauche à droite. */
function readable(text: string): string {
  const plain = text.replace(FORMS, (s) => s.normalize("NFKC"));
  if (!isRtl(plain)) return plain;
  return [...plain]
    .reverse()
    .join("")
    .replace(/[\d\u0660-\u0669\u06F0-\u06F9][\d\u0660-\u0669\u06F0-\u06F9.,]*/gu, (n) => [...n].reverse().join(""));
}

/** Les mots dans l'ordre de lecture, chacun avec sa place d'origine. */
export function readingOrder<T extends PlacedWord>(words: T[]): T[] {
  const out = words.map((w) => ({ ...w, text: readable(w.text) }));
  const follows = (a: T, b: T) => {
    const h = Math.max(a.y1 - a.y0, b.y1 - b.y0);
    return Math.abs(a.y0 + a.y1 - b.y0 - b.y1) < h && b.x0 >= a.x0 && b.x0 - a.x1 < h;
  };
  for (let i = 0; i < out.length; i++) {
    if (!isRtl(out[i]!.text)) continue;
    let last = i;
    for (let k = i + 1; k < out.length && follows(out[k - 1]!, out[k]!) && !LTR.test(out[k]!.text); k++)
      if (isRtl(out[k]!.text)) last = k;
    if (last > i) out.splice(i, last - i + 1, ...out.slice(i, last + 1).reverse());
    i = last;
  }
  return out;
}

/** Même chose pour écrire une ligne de gauche à droite (Word, Excel) : la place reste, le texte change de mot. */
export function readablePlaces<T extends PlacedWord>(words: T[]): T[] {
  const read = readingOrder(words);
  return words.map((w, i) => ({ ...w, text: read[i]!.text }));
}
