import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { Card, PageHeader } from "@/components/ui/primitives";
import { CatalogueImport } from "./catalogue-import";

export const metadata: Metadata = { title: "Importer mes fournisseurs" };

export default async function ImportSuppliersPage() {
  await requirePage("purchases.manage");
  return (
    <>
      <PageHeader eyebrow="ALTAIR Achats" title="Importer mes fournisseurs et mes articles" />
      <Card>
        <p className="mb-4 text-sm text-muted">
          Déposez l&apos;export de votre ancien logiciel d&apos;achats ou un simple tableau : chaque fournisseur est créé avec les adresses qui reçoivent
          les bons de commande, son minimum et ses frais de livraison, puis chaque article avec son prix, son conditionnement et sa photo automatique.
          Le logo de chaque fournisseur est cherché sur son propre site.
        </p>
        <CatalogueImport />
      </Card>
    </>
  );
}
