"use client";
import { Keyboard, Search, X } from "lucide-react";
import { fermerFenetre, ouvrirFenetre, surAnnulation } from "@/lib/web/fermer-fenetre";
import { AideRaccourcis, box } from "./quick-search-aide";
import { useRechercheRapide, type QuickSearchProps } from "./quick-search-etat";
import { AvisRecherche, ListeRecherche } from "./quick-search-liste";

/** Fenêtres de recherche et d'aide des raccourcis, chargées à part par `QuickSearch` (quick-search.tsx) à leur première ouverture. */
export function QuickSearchDialogs({ ask, takeEarly, pages, storageKey, categories, ctrl }: QuickSearchProps) {
  const r = useRechercheRapide({ ask, takeEarly, pages, storageKey });
  const { dialog, help, input, query, pending, listId, rows, current, onQuery, onListKey } = r;

  return (
    <>
      <dialog
        ref={dialog}
        aria-label="Rechercher"
        data-quick-search
        onCancel={surAnnulation}
        className={`${box} mt-[12vh] w-[min(640px,calc(100vw-2rem))] [@media(max-height:500px)]:mt-2`}
        onClick={(e) => {
          if (e.target === dialog.current) fermerFenetre(dialog.current);
        }}
      >
        <div className="flex items-center gap-2 border-b border-border px-4">
          <Search aria-hidden className="h-5 w-5 shrink-0 text-muted" />
          <input
            ref={input}
            type="text"
            enterKeyHint="search"
            value={query}
            onChange={(e) => onQuery(e.target.value)}
            onKeyDown={onListKey}
            autoComplete="off"
            spellCheck={false}
            role="combobox"
            aria-expanded={rows.length > 0}
            aria-controls={listId}
            aria-activedescendant={rows[current] ? `${listId}-${rows[current]!.id}` : undefined}
            aria-autocomplete="list"
            placeholder="Page, salarié, produit…"
            aria-label="Rechercher"
            maxLength={60}
            className="h-14 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted focus:shadow-none! focus-visible:outline-none"
          />
          {pending && (
            <span className="text-xs text-muted" role="status">
              Recherche…
            </span>
          )}
          <button
            type="button"
            onClick={() => fermerFenetre(dialog.current)}
            aria-label="Fermer"
            className="grid h-10 w-10 shrink-0 place-items-center rounded-full hover:bg-surface-2"
          >
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>
        <AvisRecherche r={r} />
        <ListeRecherche r={r} />
        <p className="hidden items-center gap-3 border-t border-border px-4 py-2.5 text-xs text-muted sm:flex">
          <span>↑ ↓ pour choisir · Entrée pour ouvrir · Échap pour fermer</span>
          <button
            type="button"
            className="ml-auto inline-flex min-h-6 items-center gap-1 font-medium hover:text-fg"
            onClick={() => {
              dialog.current?.close();
              ouvrirFenetre(help.current);
            }}
          >
            <Keyboard className="h-3.5 w-3.5" aria-hidden />
            Raccourcis
          </button>
        </p>
      </dialog>

      <AideRaccourcis help={help} categories={categories} ctrl={ctrl} />
    </>
  );
}
