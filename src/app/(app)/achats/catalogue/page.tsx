import type { Metadata } from "next";
import { AutoForm } from "@/components/purchasing/auto-form";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { redirect } from "next/navigation";
import { hasPermission } from "@/lib/auth/permissions";
import { orderingCatalog } from "@/lib/services/purchasing/order-catalog";
import { suppliersWithLogo } from "@/lib/services/purchasing/supplier-directory";
import { suppliersWithCustomerRef } from "@/lib/services/purchasing/supplier-customer-refs";
import { EmptyState, Select, buttonClass } from "@/components/ui/primitives";
import { ModuleHeader } from "@/components/purchasing/module-header";
import { loadScope } from "../../scope-data";
import { listFamilyIcons } from "@/lib/services/platform/platform-family-icons";
import { listFamilySettings } from "@/lib/services/purchasing/purchase-families";
import { familyVisual, orderFamilies } from "@/lib/purchasing/family-settings";
import { CatalogShop, type ShopItem } from "./shop";
import { budgetBoard } from "@/lib/services/purchasing/purchase-budgets";
import { budgetViews } from "@/components/purchasing/budget-views";
import type { CatalogItem } from "@/lib/services/purchasing/order-catalog";

/** Seuls les champs affichés partent vers le téléphone (v0.257) : page bien plus légère avec ~900 produits. */
// Envoyés en un seul texte JSON (v0.677), champs vides omis : le téléphone le lit d'un coup (JSON.parse natif) au lieu de
// décoder ~900 objets valeur par valeur ; ouverture de Commander plus rapide.
function toShopItem(it: CatalogItem): ShopItem {
  return {
    itemId: it.itemId,
    name: it.name,
    family: it.family,
    unit: it.unit,
    netQuantity: it.netQuantity,
    netUnit: it.netUnit,
    image: it.image,
    packLabel: it.packLabel,
    packSize: it.packSize,
    suggested: it.suggested,
    suggestedFrom: it.suggestedFrom,
    usual: it.usual,
    dishes: it.dishes,
    baseLabel: it.baseLabel,
    cheapest: it.cheapest,
    offers: it.offers.map((o) => ({
      supplierId: o.supplierId,
      unitPriceHt: o.unitPriceHt,
      normalized: o.normalized,
      packSize: o.packSize,
      packLabel: o.packLabel,
    })),
  };
}

export const metadata: Metadata = { title: "Commander" };

export default async function CataloguePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("purchases.view");
  // Les produits et les pertes sont lus aussi : refus expliqué plutôt qu'une page en erreur (audit 360°, C08-081).
  if (!hasPermission(s.ctx, "stock.view")) redirect("/acces-refuse?permission=stock.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.selection === "all" ? scope.establishments[0]?.id : scope.selection;
  if (!est) return <EmptyState title="Aucun établissement accessible" />;
  const [cat, logos, withRef, familyIcons, familySettings, board] = await Promise.all([
    orderingCatalog(s.ctx, est),
    suppliersWithLogo(s.ctx),
    suppliersWithCustomerRef(s.ctx, est),
    listFamilyIcons(),
    listFamilySettings(s.ctx),
    budgetBoard(s.ctx, est),
  ]);
  // Catégories du restaurant (v0.356) : son ordre et ses vignettes (image importée, icône choisie ou automatique).
  const families = orderFamilies(cat.families, familySettings);
  const familyImages = Object.fromEntries(families.map((f) => [f, familyVisual(f, familySettings, familyIcons)]));
  const canManage = hasPermission(s.ctx, "purchases.manage");
  return (
    <>
      <ModuleHeader title="Commander">
        {scope.establishments.length > 1 ? (
          <AutoForm className="flex items-center gap-2" label="Établissement">
            <Select
              name="e"
              defaultValue={est}
              className="h-10 max-w-[9.5rem] truncate text-sm sm:max-w-none"
              aria-label="Établissement"
            >
              {scope.establishments.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </Select>
          </AutoForm>
        ) : null}
      </ModuleHeader>
      {!cat.items.length ? (
        <EmptyState
          title="Aucun produit à commander pour l'instant"
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <Link href="/achats/mercuriales" className={buttonClass("primary", "sm")}>
                Importer une mercuriale
              </Link>
              <Link href="/fournisseurs" className={buttonClass("secondary", "sm")}>
                Fournisseurs
              </Link>
            </div>
          }
        >
          Un produit apparaît ici dès qu&apos;un fournisseur a un prix pour lui : mercuriale importée, offre saisie ou
          dernier prix payé chez son fournisseur habituel.
        </EmptyState>
      ) : (
        <CatalogShop
          establishmentId={est}
          canManage={canManage}
          canApprove={hasPermission(s.ctx, "purchases.approve")}
          budgets={budgetViews(board)}
          today={cat.today}
          time={cat.time}
          families={families}
          familyImages={familyImages}
          itemsJson={JSON.stringify(cat.items.map(toShopItem), (_k, v: unknown) => (v === null ? undefined : v))}
          suppliers={cat.suppliers.map((x) => ({
            ...x,
            logo: logos.get(x.id) ?? null,
            noCustomerRef: !withRef.has(x.id),
          }))}
        />
      )}
    </>
  );
}
