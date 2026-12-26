"use client";
/** Fournisseurs cochés : barre d'actions en bas de l'écran. */
import { Shapes, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/primitives";
import { plural, type ChoixFournisseurs } from "./supplier-select-etat";

export function BarreFournisseurs({ c }: { c: ChoixFournisseurs }) {
  const { selected, error, pending, preview, stop, openFamily, ask } = c;
  return (
    <div
      className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-surface/95 px-4 py-3 shadow-float backdrop-blur"
      data-supplier-select-bar
    >
      <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-3">
        <p className="text-sm font-medium">
          {selected.size
            ? plural(selected.size, "fournisseur coché", "fournisseurs cochés")
            : "Cochez des fournisseurs"}
        </p>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <div className="ml-auto flex items-center gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={stop}>
            Annuler
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={!selected.size || pending}
            onClick={openFamily}
            data-supplier-family-change
          >
            <Shapes className="h-4 w-4" aria-hidden /> Changer de famille
          </Button>
          <Button
            type="button"
            variant="danger"
            size="sm"
            disabled={!selected.size || pending}
            onClick={ask}
            data-supplier-delete
          >
            <Trash2 className="h-4 w-4" aria-hidden /> {pending && !preview ? "Vérification…" : "Supprimer"}
          </Button>
        </div>
      </div>
    </div>
  );
}
