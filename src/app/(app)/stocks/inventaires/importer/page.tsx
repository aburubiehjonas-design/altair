import type { Metadata } from "next";
import { LienIci } from "@/components/ui/lien-ici";
import { requirePage } from "@/lib/auth/session";
import { listItems } from "@/lib/services/purchasing/stock";
import { serviceDay } from "@/lib/team/clock";
import { todayParis } from "@/lib/web/scope";
import { Card, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../../scope-data";
import { InventoryImportForm } from "./import-form";

export const metadata: Metadata = { title: "Importer un inventaire" };

export default async function ImportInventoryPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("stock.manage");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const items = (await listItems(s.ctx))
    .filter((i) => !i.archivedAt)
    .map((i) => ({
      id: i.id,
      name: i.name,
      unit: i.unit,
      packSize: i.packSize,
      netQuantity: i.netQuantity,
      netUnit: i.netUnit,
    }));
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Stocks"
        title="Importer un inventaire"
        description="Votre inventaire initial (ou un comptage fait ailleurs) depuis Excel, CSV ou PDF. ALTAIR reconnaît vos produits, convertit les unités (g → kg, cl → L, colis × contenance) et peut créer les produits absents. Vous vérifiez l'aperçu avant que rien ne soit enregistré."
        actions={
          <LienIci href="/stocks/inventaires" className="text-sm text-muted hover:text-fg max-sm:hidden">
            ← Inventaires
          </LienIci>
        }
      />
      <Card>
        {!scope.establishments.length ? (
          <EmptyState title="Aucun établissement accessible" />
        ) : (
          <InventoryImportForm
            establishments={scope.establishments}
            defaultEstablishmentId={scope.selection === "all" ? scope.establishments[0]!.id : scope.selection}
            today={todayParis()}
            defaultDate={serviceDay(new Date())}
            items={items}
          />
        )}
        <p className="mt-6 text-xs leading-relaxed text-muted">
          Colonnes reconnues : désignation (ou produit, article), quantité (ou stock), et si présentes référence, unité,
          famille et prix unitaire HT. Un PDF doit contenir du texte (pas une photo scannée). Excel 97-2003 (.xls) :
          enregistrez-le d&apos;abord en .xlsx.
        </p>
      </Card>
    </>
  );
}
