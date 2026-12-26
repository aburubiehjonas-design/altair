/** AltairPDF : pages choisies en touchant les vignettes, écrites dans le champ « Pages » (« 1-3, 5 »). Règles pures. */
import { parsePageRanges } from "@/lib/pdf-engine/parse";

/** Pages écrites dans le champ, dans leur ordre. Champ vide ou pas encore lisible : aucune. */
export function chosenPages(value: string, total: number): number[] {
  if (!value.trim()) return [];
  const r = parsePageRanges(value, total);
  return "pages" in r ? [...new Set(r.pages)] : [];
}

/** Pages en plages courtes : 1, 2, 3 et 5 donnent « 1-3, 5 ». L'ordre donné est gardé. */
export function writePages(pages: number[]): string {
  const runs: [number, number][] = [];
  for (const p of pages) {
    const last = runs.at(-1);
    if (last && last[1] === p - 1) last[1] = p;
    else runs.push([p, p]);
  }
  return runs.map(([a, b]) => (a === b ? `${a}` : b === a + 1 ? `${a}, ${b}` : `${a}-${b}`)).join(", ");
}

/** Vignette touchée : la page s'ajoute au choix, ou en sort. Un choix écrit dans un autre ordre (« 5, 1-3 ») garde cet ordre. */
export function togglePage(value: string, page: number, total: number): string {
  const pages = chosenPages(value, total);
  if (pages.includes(page)) return writePages(pages.filter((p) => p !== page));
  const sorted = pages.every((p, i) => !i || p > pages[i - 1]!);
  const next = [...pages, page];
  return writePages(sorted ? next.sort((a, b) => a - b) : next);
}
