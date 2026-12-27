import { deNom } from "@/lib/format/lieu";
import Link from "next/link";
import { getSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { Card, CardTitle, EmptyState, buttonClass } from "@/components/ui/primitives";
import { archiveSupplierOffersAction } from "../../achats/actions";
import { ActionForm } from "@/components/ui/action-form";
import { OfferTable, type OfferRow } from "./offer-table";

const OFFERS_SHOWN = 20;
const EXPORTS = { xlsx: "Excel", csv: "CSV", pdf: "PDF" };

/** Les prix de ce fournisseur : exports, liste et suppression. */
export function MercurialeFournisseur({
  sup,
  offerRows,
  canChangeShared,
}: {
  sup: NonNullable<Awaited<ReturnType<typeof getSupplier>>>;
  offerRows: OfferRow[];
  canChangeShared: boolean;
}) {
  return (
    <Card className="xl:col-span-2" data-supplier-offers>
      <CardTitle
        hint="Prix normalisé au kg, au litre ou à l'unité de stock"
        action={
          canChangeShared && offerRows.length > 0 ? (
            <div data-supplier-mercuriale-delete>
              <ActionForm
                action={archiveSupplierOffersAction}
                submit="Supprimer toute la mercuriale"
                hidden={{ supplierId: sup.id }}
                buttonClass="text-sm font-semibold text-danger hover:underline"
                confirm={`Supprimer toute la mercuriale ${deNom(sup.name)} (${offerRows.length} ligne${offerRows.length > 1 ? "s" : ""}) ? Les commandes, réceptions et factures passées restent intactes.`}
                className="space-y-0"
              />
            </div>
          ) : undefined
        }
      >{`Mercuriale (${offerRows.length})`}</CardTitle>
      {!offerRows.length ? (
        <EmptyState title="Aucune offre active">
          L&apos;import d&apos;une mercuriale crée les offres de ce fournisseur ; une offre peut aussi être saisie sur
          la fiche prix d&apos;un produit.
        </EmptyState>
      ) : (
        <>
          {/* Demande de Jonas du 26/12/2026 : la mercuriale s'exporte aussi depuis la fiche, sans passer par Mercuriales. */}
          <p className="mb-3 flex flex-wrap items-center gap-2 text-meta text-muted" data-supplier-export>
            Exporter
            {(["xlsx", "csv", "pdf"] as const).map((f) => (
              <a
                key={f}
                href={`/achats/mercuriales/export?quoi=fournisseur&fournisseur=${sup.id}&format=${f}`}
                download
                aria-label={`Exporter la mercuriale ${deNom(sup.name)} en ${EXPORTS[f]}`}
                className={buttonClass("secondary", "sm")}
              >
                {EXPORTS[f]}
              </a>
            ))}
          </p>
          <OfferTable rows={offerRows} first={OFFERS_SHOWN} canDelete={canChangeShared} />
          {offerRows.length > OFFERS_SHOWN && (
            <Link
              href={`/achats/mercuriales?fournisseur=${sup.id}`}
              className="-mb-2 inline-block py-2 text-sm font-medium text-accent hover:underline"
            >
              Chercher dans la mercuriale {deNom(sup.name)} →
            </Link>
          )}
        </>
      )}
    </Card>
  );
}
