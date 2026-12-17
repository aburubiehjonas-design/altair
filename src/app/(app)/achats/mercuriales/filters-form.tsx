"use client";
import type { ReactNode } from "react";

/** Filtres des mercuriales : choisir un fournisseur relance la page aussitôt (sans touche Entrée), ce qui affiche « Supprimer toute la mercuriale ». */
export function MercurialeFiltersForm({ children }: { children: ReactNode }) {
  return (
    <form
      method="get"
      role="search"
      aria-label="Rechercher"
      className="mb-5 flex flex-wrap items-center gap-2"
      onChange={(e) => {
        if ((e.target as HTMLElement).tagName === "SELECT") e.currentTarget.requestSubmit();
      }}
    >
      {children}
      <button type="submit" className="sr-only">
        Filtrer
      </button>
    </form>
  );
}
