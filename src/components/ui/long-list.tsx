"use client";
import { useDeferredValue, useMemo, useState, useTransition, type ReactNode } from "react";
import { cn } from "@/components/ui/cn";
import { Input } from "@/components/ui/primitives";
import { searchKey } from "@/lib/search/pages";

/** En dessous, toute la liste se lit d'un coup d'œil : ni recherche, ni bouton. */
export const LONG_LIST_FILTER_FROM = 8;
/** Lignes montrées d'abord ; la recherche porte toujours sur toutes. */
export const LONG_LIST_STEP = 20;

/** Rang des lignes trouvées : celles qui contiennent le texte cherché, toutes sans texte. `cles` : textes passés par searchKey. */
export function longListFound(cles: string[], query: string): number[] {
  const key = searchKey(query);
  const mots = key.split(" ");
  return cles.flatMap((s, i) => (mots.every((m) => s.includes(m)) ? [i] : []));
}

/**
 * Longue liste de réglages (audit 360° C07-007 et C07-015) : recherche dès 8 lignes, 20 lignes puis « Tout
 * afficher », recherche comprise : une lettre qui en trouve 270 ne les dessine pas toutes (C07-194).
 * Une ligne écartée est seulement masquée : une fiche ouverte dedans garde ce qui y était tapé.
 */
export function LongList({
  rows,
  placeholder,
  empty,
  filterClassName,
  itemClassName,
  lead,
}: {
  rows: { id: string; search: string; node: ReactNode; member?: string }[];
  /** Ex. « Chercher un membre ». */
  placeholder: string;
  /** Ex. « Aucun membre ne correspond. » */
  empty: string;
  filterClassName?: string;
  itemClassName?: string;
  /** Action de la liste (« Inviter un membre »), sur la même ligne que la recherche. */
  lead?: ReactNode;
}) {
  const [q, setQ] = useState("");
  const [all, setAll] = useState(false);
  const [ouvre, demarrer] = useTransition();
  // Téléphone lent, 276 membres : la lettre tapée s'affiche d'abord, la liste suit (C07-194).
  const cherche = useDeferredValue(q);
  const cles = useMemo(() => rows.map((r) => searchKey(r.search)), [rows]);
  const trouves = useMemo(() => longListFound(cles, cherche), [cles, cherche]);
  const shown = useMemo(() => new Set(all ? trouves : trouves.slice(0, LONG_LIST_STEP)), [trouves, all]);
  const rest = trouves.length - shown.size;
  return (
    <>
      {(lead || rows.length >= LONG_LIST_FILTER_FROM) && (
        <div className={cn(!!lead && "flex flex-wrap items-start gap-3", filterClassName)}>
          {lead}
          {rows.length >= LONG_LIST_FILTER_FROM && (
            <Input
              type="search"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setAll(false);
              }}
              placeholder={placeholder}
              aria-label={placeholder}
              autoComplete="off"
              data-list-filter
              className={lead ? "min-w-0 flex-1 basis-60" : undefined}
            />
          )}
        </div>
      )}
      <ul className="divide-y divide-border">
        {rows.map((r, i) => (
          <li key={r.id} hidden={!shown.has(i)} className={itemClassName} data-member={r.member}>
            {r.node}
          </li>
        ))}
      </ul>
      {rest > 0 && (
        <button
          type="button"
          onClick={() => demarrer(() => setAll(true))}
          disabled={ouvre}
          className="flex min-h-12 w-full items-center justify-center px-4 text-sm font-semibold text-accent touch-manipulation"
          data-list-more
        >
          {ouvre ? "Affichage…" : `Tout afficher (${trouves.length})`}
        </button>
      )}
      <p className={cn("text-sm text-muted", !!cherche.trim() && shown.size === 0 && "px-4 py-3")} role="status">
        {cherche.trim() && shown.size === 0 ? empty : ""}
      </p>
    </>
  );
}
