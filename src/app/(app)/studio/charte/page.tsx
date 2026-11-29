import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { getBrand } from "@/lib/services/studio";
import { EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { BrandForm } from "./brand-form";

export const metadata: Metadata = { title: "Charte graphique" };

export default async function BrandPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("marketing.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  if (!est) return <EmptyState title="Aucun établissement">Créez d&apos;abord un établissement.</EmptyState>;
  const brand = await getBrand(s.ctx, est.id);
  return (
    <>
      <PageHeader eyebrow={`Studio · ${est.name}`} title="Charte graphique"
        description="Couleurs, police, logo et coordonnées utilisés sur tous les visuels de cet établissement. Choisissez une palette de départ puis ajustez-la ; l'aperçu montre le rendu." />
      <BrandForm establishmentId={est.id} brand={brand} establishmentName={brand.establishmentName} logoUrl={brand.hasLogo ? `/studio/logo/${est.id}` : null}
        canManage={hasPermission(s.ctx.role, "marketing.manage")} />
    </>
  );
}
