"use client";
/** Fournisseurs cochés : ce qui sera effacé et gardé, avant la suppression définitive. */
import { X } from "lucide-react";
import { Button, buttonClass } from "@/components/ui/primitives";
import { formatEUR, Money } from "@/lib/finance/money";
import type { SupplierDeletionPreview } from "@/lib/services/purchasing/supplier-deletion";
import { fermerFenetre, surAnnulation } from "@/lib/web/fermer-fenetre";
import { plural, type ChoixFournisseurs } from "./supplier-select-etat";

export function FenetreSuppression({ c }: { c: ChoixFournisseurs }) {
  const { dialog, preview, setPreview, pending, confirm } = c;
  return (
    <dialog
      ref={dialog}
      onCancel={surAnnulation}
      aria-label="Supprimer des fournisseurs"
      onClose={() => setPreview(null)}
      data-supplier-delete-dialog
      className="m-auto w-[min(560px,calc(100vw-2rem))] rounded-3xl border border-border bg-surface p-0 text-fg shadow-float backdrop:bg-fg/30"
    >
      {preview && (
        <>
          <div className="flex items-center justify-between border-b border-border px-6 py-5">
            <h2 className="text-xl font-bold">
              Supprimer {plural(preview.totals.suppliers, "fournisseur", "fournisseurs")} ?
            </h2>
            <button
              type="button"
              onClick={() => fermerFenetre(dialog.current)}
              aria-label="Fermer"
              className="grid h-10 w-10 place-items-center rounded-full hover:bg-surface-2"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
          <EffaceEtGarde preview={preview} />
          <div className="flex justify-end gap-2 border-t border-border px-6 py-4">
            <button type="button" onClick={() => fermerFenetre(dialog.current)} className={buttonClass("ghost", "sm")}>
              Annuler
            </button>
            <Button
              type="button"
              variant="danger"
              size="sm"
              disabled={pending}
              onClick={confirm}
              data-supplier-delete-confirm
            >
              {pending ? "Suppression…" : "Supprimer définitivement"}
            </Button>
          </div>
        </>
      )}
    </dialog>
  );
}

function EffaceEtGarde({ preview }: { preview: SupplierDeletionPreview }) {
  return (
    <div className="max-h-[65vh] space-y-5 overflow-y-auto px-6 py-5 text-sm">
      <section>
        <p className="mb-2 font-semibold">Sera effacé</p>
        <ul className="space-y-1 text-fg" data-supplier-delete-totals>
          <li>
            {plural(preview.totals.prices, "prix de mercuriale", "prix de mercuriale")}
            {preview.totals.priceHistory > 0 &&
              ` et ${plural(preview.totals.priceHistory, "ligne", "lignes")} d'historique de prix`}
          </li>
          {preview.totals.customerRefs > 0 && (
            <li>{plural(preview.totals.customerRefs, "numéro client", "numéros client")}</li>
          )}
          {preview.totals.templates > 0 && (
            <li>{plural(preview.totals.templates, "commande type", "commandes types")}</li>
          )}
          {preview.totals.logos > 0 && <li>{plural(preview.totals.logos, "logo", "logos")}</li>}
          <li>Le planning de livraison, le franco et les coordonnées</li>
        </ul>
      </section>
      {preview.totals.history > 0 && (
        <section className="rounded-2xl bg-surface-2 px-4 py-3">
          <p className="font-semibold">Gardé pour l&apos;historique</p>
          <p className="mt-1 text-muted">
            {plural(
              preview.totals.history,
              "commande, réception ou facture passée reste",
              "commandes, réceptions ou factures passées restent",
            )}{" "}
            (comptabilité et HACCP), avec le nom du fournisseur.
          </p>
        </section>
      )}
      {preview.totals.drafts + preview.totals.pending + preview.totals.credits > 0 && (
        <section className="rounded-2xl bg-surface-2 px-4 py-3" data-supplier-delete-open>
          <p className="font-semibold">Encore en cours</p>
          <ul className="mt-1 list-disc space-y-1 pl-5 text-muted">
            {preview.totals.pending > 0 && (
              <li>
                {plural(
                  preview.totals.pending,
                  "commande attendue : vous pourrez la réceptionner",
                  "commandes attendues : vous pourrez les réceptionner",
                )}
              </li>
            )}
            {preview.totals.drafts > 0 && (
              <li>
                {plural(
                  preview.totals.drafts,
                  "brouillon : il ne pourra plus partir",
                  "brouillons : ils ne pourront plus partir",
                )}
              </li>
            )}
            {preview.totals.credits > 0 && (
              <li>
                {plural(preview.totals.credits, "demande d'avoir", "demandes d'avoir")} (
                {formatEUR(Money.of(preview.totals.creditsHt))} HT à récupérer) : relancez avant de supprimer,
                l&apos;adresse e-mail sera effacée
              </li>
            )}
          </ul>
        </section>
      )}
      <ul className="divide-y divide-border rounded-2xl border border-border" data-supplier-delete-lines>
        {preview.lines.map((l) => (
          <li key={l.id} className="flex items-baseline justify-between gap-3 px-4 py-2.5">
            <span className="font-medium">{l.name}</span>
            <span className="shrink-0 text-xs text-muted">
              {plural(l.prices, "prix", "prix")}
              {l.history > 0 && ` · ${plural(l.history, "pièce gardée", "pièces gardées")}`}
            </span>
          </li>
        ))}
      </ul>
      <p className="font-medium text-danger">
        C&apos;est définitif : rien ne pourra être restauré. Les produits restent dans vos fiches techniques et
        inventaires.
      </p>
    </div>
  );
}
