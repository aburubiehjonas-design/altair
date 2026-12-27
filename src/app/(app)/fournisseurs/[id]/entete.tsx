import Link from "next/link";
import { FileSpreadsheet, Plus } from "lucide-react";
import { getSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { PageHeader, buttonClass } from "@/components/ui/primitives";
import { SupplierAvatar } from "@/components/purchasing/supplier-avatar";
import { SupplierLogoForm } from "./logo-form";
import { formatPhone } from "@/lib/contact";

/** En-tête de la fiche fournisseur : coordonnées, raccourcis et logo. */
export function EnteteFournisseur({
  sup,
  logo,
  canManage,
  canPrices,
  central,
  historique,
}: {
  sup: NonNullable<Awaited<ReturnType<typeof getSupplier>>>;
  logo: number | null;
  canManage: boolean;
  canPrices: boolean;
  central: boolean;
  historique: React.ReactNode;
}) {
  return (
    <>
      <PageHeader
        eyebrow="Fournisseur"
        title={sup.name}
        description={
          [sup.contactName, formatPhone(sup.phone), sup.email].filter(Boolean).join(" · ") ||
          "Coordonnées non renseignées"
        }
        actions={
          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            <Link href="/fournisseurs" className="text-sm text-muted hover:text-fg max-sm:hidden">
              ← Fournisseurs
            </Link>
            {canPrices && !sup.archivedAt && (
              <Link href={`/fournisseurs/${sup.id}/tarifs`} className={buttonClass("secondary", "sm")}>
                <FileSpreadsheet className="h-4 w-4" /> Importer une mercuriale
              </Link>
            )}
            {canManage && central && !sup.archivedAt && (
              <Link href={`/achats/factures/nouvelle?fournisseur=${sup.id}`} className={buttonClass("primary", "sm")}>
                <Plus className="h-4 w-4" /> Saisir une facture
              </Link>
            )}
          </div>
        }
      />
      {historique}
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <SupplierAvatar id={sup.id} name={sup.name} logo={logo} size="lg" />
        <p className="text-xs text-muted">
          {[
            sup.siret ? `SIRET ${sup.siret}` : null,
            [sup.addressLine, sup.postalCode, sup.city].filter(Boolean).join(" "),
          ]
            .filter(Boolean)
            .join(" · ") ||
            (canManage && !sup.archivedAt ? (
              <Link
                href={`/fournisseurs/${sup.id}?modifier=1#modifier`}
                className="font-medium text-accent hover:underline"
              >
                Compléter la fiche
              </Link>
            ) : (
              "SIRET et adresse non renseignés"
            ))}
        </p>
        {canManage && !sup.archivedAt && (
          <div className="ml-auto">
            <SupplierLogoForm id={sup.id} hasLogo={!!logo} />
          </div>
        )}
      </div>
    </>
  );
}
