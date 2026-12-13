/**
 * Prix de la carte (v0.396) : hausse ou baisse par rubrique (« +3 % sur les desserts ») et historique des prix
 * (« Croque-monsieur : 12 € → 13 € », gardé à chaque enregistrement). Règles pures, en centimes entiers.
 */
import { adjustPrice, isPrice, type CardItem, type PriceChange, type Rounding } from "./rules";
import { allItems, current } from "./layout";
import { readSections, setText, type CardState } from "./chat";

/** Rubriques de la carte qui ont au moins un prix (choix « Sur » de l'onglet Prix). */
export function priceSections(items: CardItem[], st: CardState): { key: string; title: string; count: number }[] {
  const out: { key: string; title: string; count: number }[] = [];
  for (const s of readSections(items, st)) {
    if (!s.title) continue;
    const count = s.dishes.reduce((n, d) => n + d.lines[0]!.prices.length, 0);
    if (count && !out.some((o) => o.key === s.key)) out.push({ key: s.key, title: s.title, count });
  }
  return out;
}

/**
 * Change les prix d'une rubrique (`section` = clé de priceSections) ou de toute la carte (null) : chaque texte qui est un
 * prix, même hors plat reconnu, quand c'est toute la carte. Rend le nouvel état et le nombre de prix changés.
 */
export function changePrices(items: CardItem[], st: CardState, section: string | null, change: PriceChange, rounding: Rounding): { state: CardState; changed: number } {
  const next: CardState = { edits: { ...st.edits }, layout: { ...st.layout, added: st.layout.added.map((a) => ({ ...a })) } };
  const ids = section === null
    ? allItems(items, st.layout).filter((i) => isPrice(current(i, st.edits, st.layout).text)).map((i) => i.id)
    : readSections(items, st).filter((s) => s.key === section).flatMap((s) => s.dishes.flatMap((d) => d.lines[0]!.prices.map((p) => p.id)));
  let changed = 0;
  for (const id of ids) {
    const it = allItems(items, next.layout).find((i) => i.id === id);
    if (!it) continue;
    const before = current(it, next.edits, next.layout).text;
    const after = adjustPrice(before, change, rounding);
    if (after === null || after === before) continue;
    setText(next, items, id, after);
    changed += 1;
  }
  return { state: next, changed };
}

export type PriceChangeLine = { name: string; from: string; to: string };
export type PriceHistoryEntry = { at: string; by: string | null; changes: PriceChangeLine[] };
export const MAX_PRICE_HISTORY = 100;
const MAX_LINES = 200;

/**
 * Prix changés entre deux états de la carte (ajoutés ou retirés exclus) : nom du plat de la ligne, ancien et nouveau prix.
 * Un prix hors plat reconnu garde « Prix » comme nom.
 */
export function priceDiff(items: CardItem[], before: CardState, after: CardState): PriceChangeLine[] {
  const prev = new Map(allItems(items, before.layout).map((i) => [i.id, current(i, before.edits, before.layout).text]));
  const names = new Map<string, string>();
  for (const s of readSections(items, after)) for (const d of s.dishes) for (const p of d.lines[0]!.prices) names.set(p.id, d.name);
  const out: PriceChangeLine[] = [];
  for (const it of allItems(items, after.layout)) {
    const from = prev.get(it.id), to = current(it, after.edits, after.layout).text;
    if (from === undefined || from === to || !isPrice(from) || !isPrice(to)) continue;
    out.push({ name: (names.get(it.id) ?? "Prix").slice(0, 120), from, to });
    if (out.length >= MAX_LINES) break;
  }
  return out;
}

/** Historique relu (jsonb) : entrées mal formées écartées, plus récente d'abord. */
export function parsePriceHistory(v: unknown): PriceHistoryEntry[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((e) => {
    const o = e as Record<string, unknown>;
    if (typeof o?.at !== "string" || !Array.isArray(o.changes)) return [];
    const changes = (o.changes as Record<string, unknown>[]).flatMap((c) => (typeof c?.name === "string" && typeof c.from === "string" && typeof c.to === "string" ? [{ name: c.name, from: c.from, to: c.to }] : []));
    return changes.length ? [{ at: o.at, by: typeof o.by === "string" ? o.by : null, changes }] : [];
  }).sort((a, b) => b.at.localeCompare(a.at));
}

/** Ajoute une entrée en tête, garde les 100 dernières. */
export function pushPriceHistory(history: PriceHistoryEntry[], entry: PriceHistoryEntry): PriceHistoryEntry[] {
  return entry.changes.length ? [entry, ...history].slice(0, MAX_PRICE_HISTORY) : history;
}
