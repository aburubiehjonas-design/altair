"use client";
/** Références cochées : barre d'actions en bas de l'écran. */
import { Eye, EyeOff, Percent, Shapes, Tag, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/primitives";
import { plural, type ChoixOffres, type OffresProps } from "./offer-bulk-etat";

export function BarreOffres({
  c,
  canHide,
  canClassify,
  canRemove,
  vatOptions,
}: { c: ChoixOffres } & Required<Pick<OffresProps, "canHide" | "canClassify" | "canRemove" | "vatOptions">>) {
  const { n, error, pending, stop, run, show } = c;
  return (
    <div
      className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-surface/95 px-4 py-3 shadow-float backdrop-blur"
      data-offer-bulk-bar
    >
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-2">
        <p className="mr-2 text-sm font-semibold" aria-live="polite">
          {n ? plural(n, "référence cochée", "références cochées") : "Cochez des références"}
        </p>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={stop}>
            Annuler
          </Button>
          {canHide && (
            <>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={!n || pending}
                onClick={() => run("hide")}
                data-offer-bulk-hide
              >
                <EyeOff className="h-4 w-4" aria-hidden /> Masquer
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={!n || pending}
                onClick={() => run("show")}
                data-offer-bulk-show
              >
                <Eye className="h-4 w-4" aria-hidden /> Afficher
              </Button>
            </>
          )}
          {canClassify && (
            <>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={!n || pending}
                onClick={() => show("family")}
                data-offer-bulk-family
              >
                <Shapes className="h-4 w-4" aria-hidden /> Catégorie
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={!n || pending}
                onClick={() => show("category")}
                data-offer-bulk-category
              >
                <Tag className="h-4 w-4" aria-hidden /> Type
              </Button>
            </>
          )}
          {vatOptions.length > 0 && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={!n || pending}
              onClick={() => show("vat")}
              data-offer-bulk-vat
            >
              <Percent className="h-4 w-4" aria-hidden /> TVA
            </Button>
          )}
          {canRemove && (
            <Button
              type="button"
              variant="danger"
              size="sm"
              disabled={!n || pending}
              onClick={() => show("delete")}
              data-offer-bulk-delete
            >
              <Trash2 className="h-4 w-4" aria-hidden /> Supprimer
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
