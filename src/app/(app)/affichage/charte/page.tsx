import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { getBrand } from "@/lib/services/studio";
import { EmptyState, PageHeader } from "@/components/ui/primitives";
import { BrandForm } from "@/components/charte/brand-form";
import { loadScope } from "../../scope-data";
import { saveBrandAction } from "../../studio/actions";

export const metadata: Metadata = { title: "Ma charte" };

/** Ma charte (v0.383) : logo, couleurs et polices du restaurant, appliqués aux affiches, formats réseaux, Google et carte. */
export default async function CharteRestaurantPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("marketing.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  if (!est) return <EmptyState title="Aucun établissement">Créez d&apos;abord un établissement.</EmptyState>;
  const brand = await getBrand(s.ctx, est.id);
  return (
    <>
      <PageHeader eyebrow={`Marketing · ${est.name}`} title="Ma charte" description="Logo, couleurs et polices : appliqués à toutes vos affiches, stories, posts et actualités Google." />
      {scope.establishments.length > 1 && (
        <nav className="mb-4 flex flex-wrap gap-2" aria-label="Établissement">
          {scope.establishments.map((e) => (
            <Link key={e.id} href={`/affichage/charte?e=${e.id}`} aria-current={e.id === est.id ? "page" : undefined}
              className={`inline-flex h-9 items-center rounded-full border px-3 text-sm ${e.id === est.id ? "border-accent bg-accent text-white" : "border-border bg-surface"}`}>{e.name}</Link>
          ))}
        </nav>
      )}
      <BrandForm establishmentId={est.id} establishmentName={brand.establishmentName} logoUrl={brand.hasLogo ? `/studio/logo/${est.id}` : null}
        canManage={hasPermission(s.ctx, "marketing.manage")} action={saveBrandAction}
        brand={{ displayName: brand.displayName, handle: brand.handle, contact: brand.contact, background: brand.background, primary: brand.primary, text: brand.text, font: brand.font,
          posterFont: brand.kit.posterFont, posterFontTitre: brand.kit.posterFontTitre, configured: brand.configured }} />
    </>
  );
}
