"use client";
import { createContext, useContext } from "react";
import { activeEntry, type NavCategory } from "@/lib/shell/categories";
import { subPageActive, type SubPage } from "./sub-pages";

const bare = (href: string) => href.split("?")[0]!;

export interface CrumbTrail {
  crumbs: { href: string; label: string }[];
  /** Parent tiré du choix de page (« Page ▾ ») : au téléphone, ce bouton le montre déjà juste en dessous (v0.680). */
  fromPicker: boolean;
}

/** Module › Page › Sous-page de la page ouverte, ou null si la navigation dit déjà où l'on est. */
export function crumbTrail(
  path: string,
  categories: readonly NavCategory[],
  levels: readonly (readonly SubPage[])[],
): CrumbTrail | null {
  const cur = activeEntry(path, categories);
  if (!cur || path === "/") return null;
  const cat = categories.find((c) => c.code === cur.category);
  const entry = cat?.entries.find((e) => e.href === cur.href);
  if (!cat || !entry) return null;
  const crumbs = [{ href: cat.href, label: cat.label }];
  if (bare(entry.href) !== bare(cat.href) || entry.label !== cat.label)
    crumbs.push({ href: entry.href, label: entry.label });
  let fromPicker = false;
  for (const items of [...(entry.children?.length ? [entry.children] : []), ...levels]) {
    const hit = items.find((i) => subPageActive(path, i));
    if (!hit || bare(hit.href) === bare(crumbs.at(-1)!.href)) continue;
    crumbs.push({ href: hit.href, label: hit.label });
    fromPicker = levels.includes(items);
  }
  // Page de la navigation elle-même : la colonne (ou le bouton « Page ▾ ») dit déjà où l'on est.
  if (crumbs.some((c) => bare(c.href) === path) || [entry.href, ...entry.also].some((h) => bare(h) === path))
    return null;
  return { crumbs, fromPicker };
}

/**
 * Navigation de la personne, lue par le fil d'Ariane et par le choix de page. Le choix de page peut ainsi dire dès le rendu
 * serveur si le fil d'Ariane montrera la même page parente, au lieu de l'afficher puis de le retirer (chantier 10, tour 13).
 */
const NavCategoriesContext = createContext<readonly NavCategory[]>([]);
export const NavCategoriesProvider = NavCategoriesContext.Provider;
export const useNavCategories = () => useContext(NavCategoriesContext);
