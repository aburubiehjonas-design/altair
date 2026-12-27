import { deNom } from "@/lib/format/lieu";
import { ActionForm } from "@/components/ui/action-form";
import { archiveSupplierOffersAction } from "../actions";
import type { MercurialesData } from "./mercuriales-donnees";

/** Retirer toute la mercuriale d'un fournisseur. */
export function SuppressionMercuriale({
  canDelete,
  canDeleteShared,
  chosen,
  chosenCount,
  offers,
}: Pick<MercurialesData, "canDelete" | "canDeleteShared" | "chosen" | "chosenCount" | "offers">) {
  return (
    <>
      {!chosen && canDelete && offers.length > 0 && (
        <p className="mb-4 text-xs text-muted" data-mercuriale-delete-hint>
          Pour supprimer toute la mercuriale d&apos;un fournisseur, choisissez-le dans la liste ci-dessus (ou ouvrez sa
          fiche).
        </p>
      )}
      {chosen && canDeleteShared && chosenCount > 0 && (
        <div
          className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-surface px-4 py-3 text-sm"
          data-mercuriale-delete
        >
          <span>
            Mercuriale <strong>{deNom(chosen.name)}</strong> : {chosenCount} ligne{chosenCount > 1 ? "s" : ""}.
          </span>
          <ActionForm
            action={archiveSupplierOffersAction}
            submit="Supprimer toute la mercuriale"
            hidden={{ supplierId: chosen.id }}
            buttonClass="text-sm font-semibold text-danger hover:underline"
            confirm={`Supprimer toute la mercuriale ${deNom(chosen.name)} (${chosenCount} ligne${chosenCount > 1 ? "s" : ""}) ? Les commandes, réceptions et factures passées restent intactes.`}
            className="space-y-0"
          />
        </div>
      )}
    </>
  );
}
