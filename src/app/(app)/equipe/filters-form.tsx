"use client";
import type { ReactNode } from "react";

/** Filtres de la liste Équipe : chaque liste déroulante relance la recherche dès qu'elle change (sans bouton). */
export function TeamFiltersForm({ children }: { children: ReactNode }) {
  return (
    <form method="get" role="search" aria-label="Filtrer l'équipe" className="mb-6 space-y-3"
      onChange={(e) => { if ((e.target as HTMLElement).tagName === "SELECT") e.currentTarget.requestSubmit(); }}>
      {children}
      <button type="submit" className="sr-only">Filtrer</button>
    </form>
  );
}
