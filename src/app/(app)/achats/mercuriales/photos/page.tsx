import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { Alert, PageHeader, buttonClass } from "@/components/ui/primitives";
import { photoLotItems } from "@/lib/services/purchasing/product-photo-lot";
import { PhotoLotForm } from "./photo-lot-form";

export const metadata: Metadata = { title: "Photos des produits en lot" };

/** Photos des produits en lot (v0.353) : un ZIP d'images, chacune posée sur le produit qui porte son nom. */
export default async function PhotoLotPage() {
  const s = await requirePage("purchases.view");
  const canManage = hasPermission(s.ctx, "stock.manage") || hasPermission(s.ctx, "purchases.manage");
  // Produits proposés par « Changer » dans l'aperçu (v0.358).
  const products = canManage
    ? (await photoLotItems(s.ctx))
        .map((p) => ({ id: p.id, name: p.name, photo: p.photo }))
        .sort((a, b) => a.name.localeCompare(b.name, "fr"))
    : [];
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Achats"
        title="Photos des produits en lot"
        description="Déposez un ZIP d'images (une par produit, nommée comme le produit). ALTAIR pose chaque image sur le bon produit, partout : Commander, panier, mercuriales, stock."
        actions={
          <Link href="/achats/mercuriales" className={buttonClass("secondary", "sm") + " h-10 max-sm:hidden"}>
            <ArrowLeft className="h-4 w-4" /> Mercuriales
          </Link>
        }
      />
      {canManage ? (
        <PhotoLotForm products={products} />
      ) : (
        <Alert tone="warning" title="Votre accès ne permet pas de changer les produits. Demandez à la direction." />
      )}
    </>
  );
}
