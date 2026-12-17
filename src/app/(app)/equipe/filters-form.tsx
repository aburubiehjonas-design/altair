"use client";
import { useState, type ReactNode } from "react";
import { SlidersHorizontal } from "lucide-react";

/**
 * Filtres de la liste Équipe : chaque liste déroulante relance la recherche dès qu'elle change (sans bouton).
 * Téléphone (audit UX lot 4, UX-25) : la recherche, puis un bouton « Filtres · n » qui ouvre les listes ; ordinateur : tout visible.
 */
export function TeamFiltersForm({
  search,
  active,
  children,
}: {
  search: ReactNode;
  active: number;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <form
      method="get"
      role="search"
      aria-label="Filtrer l'équipe"
      className="mb-6 space-y-3"
      onChange={(e) => {
        if ((e.target as HTMLElement).tagName === "SELECT") e.currentTarget.requestSubmit();
      }}
    >
      <div className="flex gap-2">
        <div className="min-w-0 flex-1">{search}</div>
        <button
          type="button"
          aria-expanded={open}
          aria-controls="team-filters"
          onClick={() => setOpen(!open)}
          data-team-filters-toggle
          className="inline-flex h-11 shrink-0 items-center gap-2 rounded-full border border-border bg-surface px-4 text-sm font-semibold text-fg md:hidden"
        >
          <SlidersHorizontal className="h-4 w-4" aria-hidden />
          Filtres
          {active ? (
            <span className="grid h-5 min-w-5 place-items-center rounded-full bg-accent px-1 text-xs text-white">
              {active}
            </span>
          ) : null}
        </button>
      </div>
      <div id="team-filters" className={open ? "" : "max-md:hidden"}>
        {children}
      </div>
      <button type="submit" className="sr-only">
        Filtrer
      </button>
    </form>
  );
}
