"use client";
/** Annuaire : filtres, recherche et bouton d'ajout. */
import { Plus, Search } from "lucide-react";
import { Input, buttonClass } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";

export function FiltresAnnuaire({
  chips,
  filter,
  setFilter,
  needle,
  q,
  setQ,
  manage,
  ajouter,
}: {
  chips: { key: string; label: string; count: number }[];
  filter: string;
  setFilter: (k: string) => void;
  needle: string;
  q: string;
  setQ: (q: string) => void;
  manage: boolean;
  ajouter: () => void;
}) {
  return (
    <div
      id="prestataires"
      className="mb-3 flex scroll-mt-24 flex-col gap-3 lg:flex-row lg:items-center lg:justify-between"
    >
      <div
        role="group"
        aria-label="Filtrer l'annuaire"
        className="-mx-4 flex gap-2 overflow-x-auto px-4 py-0.5 [scrollbar-width:none] lg:mx-0 lg:flex-wrap lg:px-0"
      >
        {chips.map((c) => (
          <button
            key={c.key}
            type="button"
            aria-pressed={!needle && filter === c.key}
            onClick={() => {
              setFilter(c.key);
              setQ("");
            }}
            className={cn(
              "inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm touch-manipulation lg:h-9",
              !needle && filter === c.key
                ? "border-accent/40 bg-accent-soft font-semibold text-accent"
                : "border-border bg-surface font-medium text-muted hover:bg-surface-2 hover:text-fg",
            )}
          >
            {c.label}
            <span className="num text-xs font-semibold">{c.count}</span>
          </button>
        ))}
      </div>
      <div className="flex gap-2">
        <div className="relative min-w-0 flex-1 lg:w-72">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
            aria-hidden
          />
          <Input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Chercher un nom, un métier…"
            aria-label="Chercher dans l'annuaire"
            className="w-full pl-9"
          />
        </div>
        {manage && (
          <button
            type="button"
            onClick={ajouter}
            className={buttonClass("primary", "md") + " shrink-0"}
            data-add-contact
          >
            <Plus className="h-4 w-4" aria-hidden />
            <span>
              Ajouter<span className="max-sm:sr-only"> un contact</span>
            </span>
          </button>
        )}
      </div>
    </div>
  );
}
