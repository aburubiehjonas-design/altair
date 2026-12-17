import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { listSuppliers } from "@/lib/services/purchasing/purchases";
import { priceListThreshold } from "@/lib/services/purchasing/price-import";
import { todayParis } from "@/lib/web/scope";
import { Card, EmptyState, PageHeader, buttonClass } from "@/components/ui/primitives";
import { PriceImportForm } from "../../../fournisseurs/[id]/tarifs/price-import-form";

export const metadata: Metadata = { title: "Importer une mercuriale" };

/**
 * Mercuriales › Importer (demande de Jonas, 13/12/2026 : « dans mercuriale la possibilité d'ajouter une mercuriale par
 * import ») : Excel, CSV, photo ou PDF, fournisseur choisi ou reconnu tout seul, puis le même aperçu que la fiche fournisseur.
 */
export default async function ImportMercurialePage({
  searchParams,
}: {
  searchParams: Promise<{ fournisseur?: string }>;
}) {
  const s = await requirePage("stock.manage");
  const { fournisseur } = await searchParams;
  const suppliers = (await listSuppliers(s.ctx)).map((x) => ({ id: x.id, name: x.name }));
  const chosen = suppliers.find((x) => x.id === fournisseur)?.id ?? "";
  return (
    <>
      <PageHeader
        eyebrow="Mercuriales"
        title="Importer une mercuriale"
        description="Excel, photo ou PDF : vous vérifiez avant d'appliquer."
        actions={
          <Link href="/achats/mercuriales" className="text-sm text-muted hover:text-fg">
            ← Mercuriales
          </Link>
        }
      />
      <Card>
        {suppliers.length ? (
          <PriceImportForm
            supplierId={chosen}
            suppliers={suppliers}
            today={todayParis()}
            thresholdPct={await priceListThreshold(s.ctx)}
            alertsLink={!s.tablet}
          />
        ) : (
          <EmptyState title="Aucun fournisseur">
            <Link href="/fournisseurs?nouveau=1#nouveau" className={buttonClass("primary", "sm") + " mt-3"}>
              Créer un fournisseur
            </Link>
          </EmptyState>
        )}
      </Card>
    </>
  );
}
