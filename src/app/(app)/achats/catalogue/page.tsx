import { isCentralPurchasing } from "@/lib/purchasing/central";
import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { orderingCatalog } from "@/lib/services/order-catalog";
import { suppliersWithLogo } from "@/lib/services/supplier-directory";
import { EmptyState, Select, buttonClass } from "@/components/ui/primitives";
import { ModuleHeader } from "@/components/purchasing/module-header";
import { loadScope } from "../../scope-data";
import { CatalogShop } from "./shop";

export const metadata: Metadata = { title: "Commander" };

export default async function CataloguePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("purchases.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.selection === "all" ? scope.establishments[0]?.id : scope.selection;
  if (!est) return <EmptyState title="Aucun établissement accessible" />;
  const [cat, logos] = await Promise.all([orderingCatalog(s.ctx, est), suppliersWithLogo(s.ctx)]);
  const canManage = hasPermission(s.ctx, "purchases.manage");
  const central = isCentralPurchasing(s.user);
  return (
    <>
      <ModuleHeader title="Commander">{scope.establishments.length > 1 ? (
          <form method="get" className="flex items-center gap-2" aria-label="Établissement">
            <Select name="e" defaultValue={est} className="h-9 text-[13px]" aria-label="Établissement">{scope.establishments.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</Select>
            <button className={buttonClass("secondary", "sm") + " h-9"}>Afficher</button>
          </form>
        ) : null}</ModuleHeader>
      {!cat.items.length ? (
        !central ? <EmptyState title="Aucun produit à commander pour l'instant">Vos fournisseurs et leurs prix sont ajoutés par l&apos;équipe ALTAIR ; ils apparaîtront ici.</EmptyState> : <EmptyState title="Aucun produit à commander pour l'instant"
          action={<div className="flex flex-wrap justify-center gap-2"><Link href="/achats/mercuriales" className={buttonClass("primary", "sm")}>Importer une mercuriale</Link><Link href="/fournisseurs" className={buttonClass("secondary", "sm")}>Fournisseurs</Link></div>}>
          Un produit apparaît ici dès qu&apos;un fournisseur a un prix pour lui : mercuriale importée, offre saisie ou dernier prix payé chez son fournisseur habituel.
        </EmptyState>
      ) : (
        <CatalogShop establishmentId={est} canManage={canManage} central={central} today={cat.today} time={cat.time} families={cat.families} items={cat.items}
          suppliers={cat.suppliers.map((x) => ({ ...x, logo: logos.get(x.id) ?? null }))} />
      )}
    </>
  );
}
