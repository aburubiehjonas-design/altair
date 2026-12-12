import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { Alert, EmptyState, PageHeader, buttonClass } from "@/components/ui/primitives";
import { listFamilySettings, listProductFamilies } from "@/lib/services/purchase-families";
import { listFamilyIcons } from "@/lib/services/platform-family-icons";
import { FAMILY_ICON_CHOICES } from "@/lib/purchasing/family-icons";
import { familyIconName, familyKey } from "@/lib/purchasing/product-images";
import { familyVisual, orderFamilies } from "@/lib/purchasing/family-settings";
import { CategoriesEditor } from "./categories-editor";

export const metadata: Metadata = { title: "Catégories des produits" };

/**
 * Catégories des produits (v0.354, demande du porteur du 12/12/2026) : chaque restaurant range ses pastilles (gauche, droite),
 * les renomme, change leur icône ou importe une image ramenée à la taille d'une icône. Appliqué dans Commander et Mercuriales.
 */
export default async function CategoriesPage() {
  const s = await requirePage("purchases.view");
  const canManage = hasPermission(s.ctx, "stock.manage") || hasPermission(s.ctx, "purchases.manage");
  const [families, settings, platformIcons] = await Promise.all([listProductFamilies(s.ctx), listFamilySettings(s.ctx), listFamilyIcons()]);
  const count = new Map(families.map((f) => [f.family, f.count]));
  const rows = orderFamilies(families.map((f) => f.family), settings).map((family) => {
    const own = settings[familyKey(family)];
    return { family, count: count.get(family) ?? 0, visual: familyVisual(family, settings, platformIcons), icon: own?.icon ?? familyIconName(family, platformIcons), custom: !!(own?.icon || own?.imageVersion) };
  });
  return (
    <>
      <PageHeader eyebrow="ALTAIR Achats" title="Catégories"
        description="Rangez vos catégories, renommez-les, changez leur icône ou importez votre propre image. Visible dans Commander et Mercuriales."
        actions={<Link href="/achats/mercuriales" className={buttonClass("secondary", "sm") + " h-10"}><ArrowLeft className="h-4 w-4" /> Mercuriales</Link>} />
      {!canManage ? <Alert tone="warning" title="Vous n'avez pas le droit de modifier les catégories." />
        : !rows.length ? <EmptyState title="Aucune catégorie pour l'instant">Donnez une famille à vos produits (fiche produit ou dépôt de mercuriale) : elle apparaît ici.</EmptyState>
        : <CategoriesEditor rows={rows} icons={FAMILY_ICON_CHOICES} />}
    </>
  );
}
