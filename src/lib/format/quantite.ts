import { formatQuantity, readableQuantity } from "@/lib/finance/format";
import type { DecimalInput } from "@/lib/finance/decimal";
import { pluralWords, pluriel } from "@/lib/format/pluriel";

/** Symboles d'unités : jamais accordés (« 3 kg », « 2 L », « 4 BIB »). */
const SYMBOLS = new Set(["kg", "g", "mg", "l", "cl", "ml", "bib"]);

/** Quantité et unité accordées : « 1 bouteille », « 2,5 kg », « 48 bouteilles », « 2 cartons » (et non « 2 Carton »). */
export function unitCount(quantity: DecimalInput, unit: string | null | undefined): string {
  const q = readableQuantity(quantity);
  const u = (unit ?? "").trim();
  if (!u) return q;
  if (SYMBOLS.has(u.toLowerCase())) return `${q} ${u}`;
  const word = u.charAt(0).toLowerCase() + u.slice(1);
  // Accord sur le nombre brut : « − » et l'espace des milliers ne se relisent pas comme un nombre.
  const raw = formatQuantity(quantity);
  return `${q}${pluriel(raw, word, pluralWords(word)).slice(raw.length)}`;
}
