"use client";
import { useState, type ReactNode } from "react";
import { cn } from "@/components/ui/cn";
import { Input } from "@/components/ui/primitives";
import { searchKey } from "@/lib/search/pages";

/** En dessous, toute la liste se lit d'un coup d'œil : ni recherche, ni bouton. */
export const LONG_LIST_FILTER_FROM = 8;
/** Lignes montrées d'abord ; la recherche porte toujours sur toutes. */
export const LONG_LIST_STEP = 20;

/** Rang des lignes affichées : celles qui contiennent le texte cherché, sinon les premières. */
export function longListShown(searches: string[], query: string, all: boolean): Set<number> {
  const key = searchKey(query);
  const mots = key.split(" ");
  const found = searches.flatMap((s, i) => (mots.every((m) => searchKey(s).includes(m)) ? [i] : []));
  return new Set(key || all ? found : found.slice(0, LONG_LIST_STEP));
}

/**
 * Longue liste de réglages (audit 360° C07-007 et C07-015) : recherche dès 8 lignes, 20 lignes puis « Tout
 * afficher ». Une ligne écartée est seulement masquée : une fiche ouverte dedans garde ce qui y était tapé.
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
  const shown = longListShown(
    rows.map((r) => r.search),
    q,
    all,
  );
  const rest = q.trim() ? 0 : rows.length - shown.size;
  return (
    <>
      {(lead || rows.length >= LONG_LIST_FILTER_FROM) && (
        <div className={cn(!!lead && "flex flex-wrap items-start gap-3", filterClassName)}>
          {lead}
          {rows.length >= LONG_LIST_FILTER_FROM && (
            <Input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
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
          onClick={() => setAll(true)}
          className="flex min-h-12 w-full items-center justify-center px-4 text-sm font-semibold text-accent touch-manipulation"
          data-list-more
        >
          Tout afficher ({rows.length})
        </button>
      )}
      <p className={cn("text-sm text-muted", !!q.trim() && shown.size === 0 && "px-4 py-3")} role="status">
        {q.trim() && shown.size === 0 ? empty : ""}
      </p>
    </>
  );
}
