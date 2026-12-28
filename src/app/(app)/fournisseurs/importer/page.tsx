import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { coversAllEstablishments } from "@/lib/services/core/scope";
import { Card, CardTitle, PageHeader } from "@/components/ui/primitives";
import { PageDescription } from "@/components/ui/page-description";
import { CatalogueImport } from "./catalogue-import";
import { PackageImport } from "./package-import";

export const metadata: Metadata = { title: "Importer mes fournisseurs" };

export default async function ImportSuppliersPage() {
  const s = await requirePage("purchases.manage");
  // Retirer les anciens prix touche tous les restaurants : même règle que l'import (C13-018, CMD-382).
  const canReplace = await coversAllEstablishments(s.ctx);
  return (
    <>
      <PageHeader eyebrow="ALTAIR Achats" title="Importer mes fournisseurs et mes articles" />
      {/* v0.517 : reprendre les fournisseurs d'un autre établissement ALTAIR (nouveau restaurant du groupe). */}
      <Card className="mb-6" id="altair">
        <CardTitle>Depuis un autre établissement ALTAIR</CardTitle>
        <div className="mb-4">
          <PageDescription card>
            Un restaurant du groupe a déjà ses fournisseurs dans ALTAIR ? Il les exporte (Fournisseurs › Exporter) et
            vous déposez ici le fichier : fiches, planning fournisseurs (jours de livraison, délai, heure limite,
            franco, cas particulier), frais de livraison, logos, produits, prix et catégories avec leurs images. Seul le
            numéro client change : vous saisissez le vôtre pour chaque fournisseur.
          </PageDescription>
        </div>
        <PackageImport />
      </Card>
      <Card>
        <CardTitle>Depuis un autre logiciel ou un tableau</CardTitle>
        <div className="mb-4">
          <PageDescription card>
            Déposez l&apos;export de votre ancien logiciel d&apos;achats ou un simple tableau : chaque fournisseur est
            créé avec les adresses qui reçoivent les bons de commande, ses jours de livraison, son délai, son heure
            limite, son minimum et ses frais de livraison, puis chaque article avec son prix, son conditionnement et sa
            photo automatique. Le logo de chaque fournisseur est cherché sur son propre site.
          </PageDescription>
        </div>
        <CatalogueImport canReplace={canReplace} />
      </Card>
    </>
  );
}
