"use client";
import { createContext, useContext, type ReactNode } from "react";
import { Check, ListChecks } from "lucide-react";
import { buttonClass } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { BarreOffres } from "./offer-bulk-barre";
import { useChoixOffres, type OffresProps } from "./offer-bulk-etat";
import { FenetreOffres } from "./offer-bulk-fenetre";

/**
 * Références fournisseurs à cocher (v0.425, demande du porteur du 13/12/2026) : « Sélectionner », cocher des lignes
 * (ou tout cocher, sur la page ou sur toutes les pages du filtre), puis une barre d'actions en bas : masquer ou afficher
 * dans Commandes, changer de catégorie, changer de type, supprimer (avec confirmation).
 */
type Ctx = {
  selecting: boolean;
  selected: Set<string>;
  toggle: (id: string) => void;
  setMany: (ids: string[], on: boolean) => void;
  pageIds: string[];
};
const SelectionContext = createContext<Ctx | null>(null);

export function OfferBulkSelection({
  pageIds,
  allIds,
  families,
  categories,
  canHide,
  canRemove,
  canClassify,
  vatOptions = [],
  children,
}: OffresProps & { children: ReactNode }) {
  const c = useChoixOffres({ pageIds, allIds, categories });
  const { selecting, selected, toggle, setMany, pageAll, everything, done, commencer, toutesLesPages } = c;

  return (
    <SelectionContext.Provider value={{ selecting, selected, toggle, setMany, pageIds }}>
      <div className="mb-3 flex min-h-8 flex-wrap items-center justify-end gap-x-4 gap-y-1 text-sm" data-offer-bulk>
        {done && (
          <p role="status" className="mr-auto text-success" data-offer-bulk-done>
            {done}
          </p>
        )}
        {selecting ? (
          <>
            <button
              type="button"
              onClick={() => setMany(pageIds, !pageAll)}
              className="font-medium text-accent hover:underline"
              data-offer-select-page
            >
              {pageAll ? "Tout décocher" : "Tout cocher"}
            </button>
            {allIds.length > pageIds.length && (
              <button
                type="button"
                onClick={toutesLesPages}
                className="font-medium text-muted hover:text-fg hover:underline"
                data-offer-select-all
              >
                {everything
                  ? "Tout décocher (toutes les pages)"
                  : `Cocher les ${allIds.length.toLocaleString("fr-FR")} références (toutes les pages)`}
              </button>
            )}
          </>
        ) : (
          <button
            type="button"
            onClick={commencer}
            className={buttonClass("secondary", "sm") + " h-10"}
            data-offer-select-start
          >
            <ListChecks className="h-4 w-4" aria-hidden /> Sélectionner
          </button>
        )}
      </div>
      <div className={cn(selecting && "pb-28")}>{children}</div>

      {selecting && (
        <BarreOffres c={c} canHide={canHide} canClassify={canClassify} canRemove={canRemove} vatOptions={vatOptions} />
      )}

      <FenetreOffres c={c} families={families} categories={categories} vatOptions={vatOptions} />
    </SelectionContext.Provider>
  );
}

/** Case d'une ligne : une cellule de plus, seulement en mode « Sélectionner ». */
export function OfferCheckCell({ id, label }: { id: string; label: string }) {
  const c = useContext(SelectionContext);
  if (!c?.selecting) return null;
  const on = c.selected.has(id);
  return (
    <td className="w-12 py-3 pl-4">
      <button
        type="button"
        role="checkbox"
        aria-checked={on}
        aria-label={`Cocher ${label}`}
        onClick={() => c.toggle(id)}
        data-offer-check={id}
        className={cn(
          "grid h-6 w-6 place-items-center rounded-md border-2 touch-manipulation",
          on ? "border-accent bg-accent text-white" : "border-border-strong bg-surface hover:border-accent",
        )}
      >
        {on && <Check className="h-3.5 w-3.5" aria-hidden />}
      </button>
    </td>
  );
}

/** En-tête de la colonne des cases : coche ou décoche toute la page. */
export function OfferCheckHead() {
  const c = useContext(SelectionContext);
  if (!c?.selecting) return null;
  const all = c.pageIds.length > 0 && c.pageIds.every((id) => c.selected.has(id));
  return (
    <th className="w-12 py-3 pl-4">
      <button
        type="button"
        role="checkbox"
        aria-checked={all}
        aria-label={all ? "Tout décocher" : "Tout cocher"}
        onClick={() => c.setMany(c.pageIds, !all)}
        className={cn(
          "grid h-6 w-6 place-items-center rounded-md border-2",
          all ? "border-accent bg-accent text-white" : "border-border-strong bg-surface hover:border-accent",
        )}
      >
        {all && <Check className="h-3.5 w-3.5" aria-hidden />}
      </button>
    </th>
  );
}
