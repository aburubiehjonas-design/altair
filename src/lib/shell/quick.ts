/**
 * « Plus vite pour les pros » (lot UX 5, v0.496) : fonctions pures de la recherche Ctrl K (UX-05), des raccourcis
 * clavier (UX-33) et de « Vos pages » (UX-34). Les pages viennent du menu déjà filtré par les droits : rien n'y apparaît
 * qu'on ne pourrait pas ouvrir.
 */
import type { NavCategory } from "./categories";

export interface QuickPage {
  href: string;
  label: string;
  group: string;
}

/** Minuscules, sans accents ni espaces doubles : « Équipe » se trouve avec « equipe ». */
export const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

/** Toutes les pages du menu (entrées et pages regroupées dessous), une fois chacune, dans l'ordre du menu. */
export function flattenPages(categories: readonly NavCategory[]): QuickPage[] {
  const out: QuickPage[] = [];
  const seen = new Set<string>();
  const add = (href: string, label: string, group: string) => {
    if (seen.has(href)) return;
    seen.add(href);
    out.push({ href, label, group });
  };
  for (const c of categories)
    for (const e of c.entries) {
      add(e.href, e.label, c.label);
      for (const ch of e.children ?? [])
        add(ch.href, ch.label === e.label ? `${e.label} · vue d'ensemble` : ch.label, `${c.label} › ${e.label}`);
    }
  return out;
}

/**
 * Pages dont le nom (ou la catégorie) a un mot qui commence par chaque mot tapé ; celles dont le nom commence par le premier
 * mot d'abord. Un morceau au milieu d'un mot ne sert que sans rien de mieux : « ratio » proposait « Déclarations ».
 * `loose` : faux dès que la recherche complète a répondu, elle connaît le mot (« eau » proposait « Tableau de bord », C08-279).
 */
export function matchPages(pages: readonly QuickPage[], query: string, limit = 6, loose = true): QuickPage[] {
  const plain = (v: string) => fold(v).replace(/[^a-z0-9]+/g, " ");
  const words = plain(query).split(" ").filter(Boolean);
  if (!words.length) return [];
  const having = (before: string) =>
    pages.filter((p) => {
      const hay = ` ${plain(`${p.label} ${p.group}`)}`;
      return words.every((w) => hay.includes(`${before}${w}`));
    });
  const sure = having(" ");
  const hits = sure.length || !loose ? sure : having("");
  const starts = (p: QuickPage) => (fold(p.label).startsWith(words[0]!) ? 0 : 1);
  return hits
    .map((p, i) => ({ p, i }))
    .sort((a, b) => starts(a.p) - starts(b.p) || a.i - b.i)
    .slice(0, limit)
    .map((x) => x.p);
}

/** Page du menu qui correspond à une adresse (le préfixe le plus long), null pour l'accueil ou une page hors menu. */
export function pageForPath(pages: readonly QuickPage[], path: string): QuickPage | null {
  const clean = path.split(/[?#]/)[0]!;
  if (clean === "/") return null;
  let best: QuickPage | null = null;
  for (const p of pages) {
    const h = p.href.split("?")[0]!;
    if (h === "/") continue;
    if ((clean === h || clean.startsWith(`${h}/`)) && (!best || h.length > best.href.split("?")[0]!.length)) best = p;
  }
  return best;
}

/** Ajoute une page en tête des pages récentes (sans doublon), en gardant les `max` dernières. */
export function pushRecent(list: readonly string[], href: string, max = 8): string[] {
  return [href, ...list.filter((h) => h !== href)].slice(0, max);
}

/** « Vos pages » : les `n` dernières pages encore présentes dans le menu de la personne (droits retirés : la page disparaît). */
export function recentPages(list: readonly string[], pages: readonly QuickPage[], n = 4): QuickPage[] {
  const byHref = new Map(pages.map((p) => [p.href, p]));
  return list
    .map((h) => byHref.get(h))
    .filter((p): p is QuickPage => !!p)
    .slice(0, n);
}

/** Raccourci « G puis lettre » : la catégorie du menu visée (null si la personne n'a pas ce module). */
export const GO_KEYS: readonly { key: string; code: NavCategory["code"] | "accueil"; label: string }[] = [
  { key: "g", code: "accueil", label: "Accueil" },
  { key: "h", code: "haccp", label: "HACCP" },
  { key: "r", code: "rh", label: "RH & Planning" },
  { key: "a", code: "achats", label: "Achats" },
  { key: "f", code: "finance", label: "Finance" },
  { key: "m", code: "marketing", label: "Marketing" },
];

export function goTarget(categories: readonly NavCategory[], key: string): string | null {
  const k = GO_KEYS.find((x) => x.key === key.toLowerCase());
  if (!k) return null;
  if (k.code === "accueil") return "/";
  return categories.find((c) => c.code === k.code)?.href ?? null;
}

/** Bouton « Nouveau … » de la page (raccourci N) : premier libellé qui commence par Nouveau, Nouvelle ou Ajouter. */
export const NEW_LABEL = /^\s*(\+\s*)?(nouveau|nouvelle|nouvel|ajouter)\b/i;
