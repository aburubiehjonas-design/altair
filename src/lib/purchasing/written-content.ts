/**
 * Contenance écrite dans une ligne ou un nom de tarif (« 250g », « 4 x 5 kg », « 1 kg 500 »). Partagé par les tarifs lus en
 * PDF ou en photo et par les fichiers Excel (C19-239, C19-240). Pur, sans flottant.
 */
import { D } from "@/lib/finance";
import { convertToItemUnit } from "@/lib/finance/stock";
import { readFileUnit } from "@/lib/purchasing/file-unit";

const MEASURE = "kgs?|kilos?|kilogrammes?|grs?|g|grammes?|litres?|lt|ltr|l|cl|ml|dl|hl";
/** Écriture des mesures que `readFileUnit` comprend. */
const plainMeasure = (u: string): string => {
  const w = u.toLowerCase();
  return w.startsWith("k") ? "kg" : w.startsWith("g") ? "g" : /^(?:l|lt|ltr|litres?)$/.test(w) ? "L" : w;
};
/** Un nombre du nom n'est pas une quantité : millésime (« Vin 2022 carton »), numéro (« Riz n°3 kg »). */
export const NAMED = "(?<!n[°o]\\s?\\d{0,3})(?!(?:19|20)\\d{2}(?![\\d.,]))";
/**
 * Contenance écrite avant le prix, collée ou non, multipliée ou non : « 250g », « 4 x 5 kg », « 24x33cl », « 75 cl x 6 ». Un
 * calibre (« 4/5 kg », « 200 g à 300 g ») n'en est pas une.
 */
const CONTENT = new RegExp(
  `(?<![\\w.,])${NAMED}(?<!\\d\\s?(?:${MEASURE})?\\s?[/àx×*–-]\\s?)(?:(\\d{1,4})\\s?[x×*]\\s?)?(\\d{1,5}(?:[.,]\\d{1,3})?)\\s?(${MEASURE})` +
    `(?:\\s?[x×*]\\s?(\\d{1,4})(?![\\d.,])|(?![a-zà-ÿ\\d]|\\s?[/à–-]\\s?\\d))`,
  "gi",
);
/** Contenance multipliée que `CONTENT` n'a pas su lire (« 2 x 24 x 33 cl »). */
const NESTED = new RegExp(`\\d\\s?[x×*]\\s?\\d{1,5}(?:[.,]\\d{1,3})?\\s?(?:${MEASURE})(?![a-zà-ÿ])`, "i");
export const MEASURED = new RegExp(`^(?:${MEASURE})$`, "i");
/** « 1 kg 500 », « 1kg500 », « 1L5 », « 1/2 kg », « 1 000 g » : ramenés à un seul nombre avant la lecture. */
const oneNumber = (head: string): string =>
  head
    // « 20 pièces de 100 g » se lit « 20 x 100 g ».
    .replace(
      /(?<![\w.,/])(\d{1,4})\s?(?:pi[èe]ces?|pces?|bouteilles?|bo[iî]tes?|pots?|sachets?|barquettes?|briques?|canettes?)\s(?:de\s|x\s?)?(?=\d{1,5}(?:[.,]\d{1,3})?\s?(?:kg|gr?|l|cl|ml)(?![a-zà-ÿ]))/gi,
      "$1 x ",
    )
    // « Lait 1L brique x6 » se lit « 1L x6 » : six litres, et non un (C03-393).
    .replace(
      /(\d\s?(?:kg|gr?|l|cl|ml))\s(?:bouteilles?|bo[iî]tes?|pots?|sachets?|barquettes?|briques?|bricks?|canettes?|plaquettes?|bidons?|pet|vp)(?=\s?[x×*]\s?\d)/gi,
      "$1",
    )
    .replace(/(?<![\w.,/])(\d{1,2})\s?(?:kg|kilo)\s?(\d{3})(?:\s?gr?)?(?![\w.,]|\s?[a-zà-ÿ])/gi, "$1,$2 kg")
    .replace(/(?<![\w.,/])(\d{1,2})l(\d{1,2})(?![\w.,])/gi, "$1,$2 L")
    .replace(/(?<![\w.,/])1\s?\/\s?([24])(?=\s?(?:kg|kilo|litre|l)(?![a-zà-ÿ]))/gi, (_, n: string) =>
      n === "2" ? "0,5" : "0,25",
    )
    .replace(/(?<![\w.,/])(\d{1,2})[ \u00a0\u202f]000(?=\s?(?:g|gr|ml)(?![a-zà-ÿ]))/gi, "$1000");
/** Contenance d'une ligne ou d'un nom ; « colis » si plusieurs se contredisent ; null s'il n'y en a pas. */
export function writtenContent(head: string): string | null {
  const line = oneNumber(head);
  const found = [...line.matchAll(CONTENT)].map((m) => {
    const times = m[1] ?? m[4];
    return { times, text: `${times ? `${times} x ` : ""}${m[2]} ${plainMeasure(m[3]!)}` };
  });
  // « Lait 1L 6x1L » : le colis entier.
  const packs = found.some((f) => f.times) ? found.filter((f) => f.times) : found;
  const texts = [...new Set(packs.map((f) => f.text.toLowerCase()))];
  if (texts.length > 1 || (!texts.length && NESTED.test(line))) return "colis";
  return packs[0]?.text ?? null;
}

/** Le nom se termine déjà par l'unité du prix (« Steak haché 150g kg ») ; « Tomates 5 kg » porte une contenance. */
const ENDS_WITH_UNIT = /(?<!\d)\s(?:kg|kilo|litre|l|pi[èe]ce|pce|unit[ée])$/i;
/**
 * Fichier sans colonne d'unité, produit compté au kilo ou au litre : la contenance écrite dans son nom (« Tomates 5kg » à
 * 12,50 € : 2,50 € le kilo). Moins d'un kilo reste lu au kilo : une portion (« Pavé de saumon 150g ») se vend souvent au poids.
 */
export function contentInName(name: string | null, unit: string): string | null {
  const base = unit === "kg" || unit === "g" ? "kg" : unit === "L" || unit === "cl" || unit === "ml" ? "L" : null;
  if (!name || !base || ENDS_WITH_UNIT.test(name.trim())) return null;
  const text = writtenContent(name.slice(0, 300));
  const file = readFileUnit(text);
  if (!text || !file) return null;
  if (text === "colis") return text;
  const { quantity, unit: from } = file.each ?? file;
  if ((from === "kg" || from === "g") !== (base === "kg")) return null;
  const total = new D(convertToItemUnit(quantity, from, base)).times(file.count ?? 1);
  return total.gt(1) ? text : null;
}
