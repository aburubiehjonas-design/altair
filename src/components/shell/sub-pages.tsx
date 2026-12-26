"use client";
import { usePathname } from "next/navigation";
import { useEffect, useId, useSyncExternalStore } from "react";
import { LienIci } from "@/components/ui/lien-ici";

/**
 * Sous-pages d'un module (audit UX lot 2b, UX-01) : une seule navigation. Les onglets de page (SubNav, onglets RH)
 * ne s'affichent plus dans la page à l'ordinateur ; ils s'inscrivent ici et la colonne de gauche les montre sous
 * l'entrée active. Au téléphone, la page garde un bouton « Page ▾ » (sub-nav.tsx).
 */
export interface SubPage {
  href: string;
  label: string;
  match?: readonly string[];
  exclude?: readonly string[];
  exact?: boolean;
  badge?: number;
}
interface Level {
  id: string;
  label: string;
  depth: number;
  items: readonly SubPage[];
}

let levels: readonly Level[] = [];
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
const EMPTY: readonly Level[] = [];

/** Inscrit un niveau de sous-pages tant que le composant est affiché (les niveaux s'empilent dans l'ordre de montage). */
/** `depth` : 0 pour les pages du module, 1 pour les pages d'un groupe ouvert (onglets RH) ; à égalité, l'ordre d'inscription. */
export function useRegisterSubPages(label: string, items: readonly SubPage[], depth = 0, enabled = true) {
  const id = useId();
  const key = JSON.stringify(items);
  useEffect(() => {
    if (!enabled) return;
    const parsed = JSON.parse(key) as SubPage[];
    const at = levels.findIndex((x) => x.id === id);
    const next =
      at >= 0
        ? levels.map((x) => (x.id === id ? { id, label, depth, items: parsed } : x))
        : [...levels, { id, label, depth, items: parsed }];
    levels = next
      .map((x, i) => [x, i] as const)
      .sort((a, b) => a[0].depth - b[0].depth || a[1] - b[1])
      .map(([x]) => x);
    emit();
    return () => {
      levels = levels.filter((x) => x.id !== id);
      emit();
    };
  }, [id, label, key, depth, enabled]);
}

export function useSubPageLevels() {
  return useSyncExternalStore(
    subscribe,
    () => levels,
    () => EMPTY,
  );
}

/** Sous-page active : `exact` compare le chemin (sans « ?… ») et chaque `match` à l'identique ; sinon par préfixe. `exclude` l'emporte. */
export function subPageActive(path: string, i: SubPage) {
  const href = i.href.split("?")[0]!;
  if ((i.exclude ?? []).some((x) => path.startsWith(x))) return false;
  if (i.exact) return path === href || (i.match ?? []).includes(path);
  return path === href || path.startsWith(href + "/") || (i.match ?? []).some((m) => path.startsWith(m));
}

/** Composant serveur → client : inscrit des sous-pages sans rien afficher (onglets RH). */
export function RegisterSubPages({ label, items, depth = 0 }: { label: string; items: SubPage[]; depth?: number }) {
  useRegisterSubPages(label, items, depth);
  return <NavHereMarker items={items} />;
}

/**
 * Audit performance PERF-19 (v0.642) : repère, dès le rendu serveur, qu'une liste de sous-pages contient la page ouverte.
 * Le fil d'Ariane, rendu avant que les sous-pages ne s'inscrivent (après hydratation), se masque alors en CSS
 * (`main:has([data-subnav-here])`) au lieu de s'afficher puis disparaître (décalage de 35 px, CLS 0,117).
 */
export function NavHereMarker({ items }: { items: readonly SubPage[] }) {
  const path = usePathname();
  return items.some((i) => i.href.split("?")[0] === path) ? <span hidden data-subnav-here /> : null;
}

const subRow = (active: boolean) =>
  `flex min-h-9 items-center gap-2 rounded-lg py-1 pl-3 pr-2 font-display text-meta ${active ? "bg-surface font-semibold text-fg shadow-xs" : "font-medium text-muted hover:bg-surface/70 hover:text-fg"}`;

/** Liste des sous-pages sous l'entrée active de la colonne (ordinateur) ; les niveaux suivants s'ouvrent sous la sous-page active. */
export function SubPagesList({
  path,
  statics,
  parentLabel,
}: {
  path: string;
  statics?: readonly SubPage[];
  parentLabel?: string;
}) {
  const dynamic = useSubPageLevels();
  // Une entrée regroupée (Marketing › Réseaux sociaux) a ses pages fixes ; les onglets de la page ouverte se rangent sous la page active.
  const all: readonly (readonly SubPage[])[] = [
    ...(statics?.length ? [statics] : []),
    ...dynamic.map((l) => l.items),
  ].filter((x) => x.length > 1);
  if (!all.length) return null;
  const render = (depth: number): React.ReactNode => {
    const items = all[depth];
    if (!items) return null;
    const current = items.find((i) => subPageActive(path, i));
    return (
      <ul
        className={`nav-label mt-0.5 space-y-0.5 border-l border-border ${depth ? "ml-3" : "ml-6"}`}
        data-nav-subpages={depth}
      >
        {items.map((i) => {
          const active = i === current;
          return (
            <li key={i.href}>
              <LienIci
                prefetch={false}
                href={i.href}
                aria-current={active && !all[depth + 1] ? "page" : active ? "true" : undefined}
                className={subRow(active)}
              >
                {/* « Trésorerie › Trésorerie » : la page qui porte le nom de l'entrée devient « Vue d'ensemble ». */}
                <span className="line-clamp-2 flex-1 leading-snug">
                  {!depth && i.label === parentLabel ? "Vue d'ensemble" : i.label}
                </span>
                {i.badge ? (
                  <span className="grid h-5 min-w-5 place-items-center rounded-full bg-ko-bright px-1 text-xs font-bold text-white">
                    {i.badge}
                  </span>
                ) : null}
              </LienIci>
              {active && render(depth + 1)}
            </li>
          );
        })}
      </ul>
    );
  };
  return (
    <div className="hidden lg:block" data-nav-sub>
      {render(0)}
    </div>
  );
}
