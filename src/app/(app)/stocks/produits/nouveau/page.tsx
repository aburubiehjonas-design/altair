import { isCentralPurchasing } from "@/lib/purchasing/central";
import { productCategories } from "@/lib/stock/inventory-groups";
import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { productVocabulary } from "@/lib/services/purchasing/products";
import { PURCHASE_UNITS } from "@/lib/services/purchasing/purchases-commun";
import { listSuppliers } from "@/lib/services/purchasing/purchases-fournisseurs";
import { Card, PageHeader } from "@/components/ui/primitives";
import { ProductForm } from "../../product-forms";

export const metadata: Metadata = { title: "Nouveau produit" };

export default async function NewProductPage() {
  const s = await requirePage("stock.manage");
  const canPurchases = hasPermission(s.ctx, "purchases.view");
  // Sans droit sur les achats, « Mercuriales » est refusée : le retour mène aux inventaires (CMD-375).
  const retour = isCentralPurchasing(s.user)
    ? { href: "/stocks", label: "Stock" }
    : canPurchases
      ? { href: "/achats/mercuriales", label: "Mercuriales" }
      : { href: "/stocks/inventaires", label: "Inventaires" };
  const [vocab, suppliers] = await Promise.all([productVocabulary(s.ctx), canPurchases ? listSuppliers(s.ctx) : []]);
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Stocks"
        title="Nouveau produit"
        description="Un produit est ce que vous stockez, comptez et utilisez dans vos recettes. Les factures d'achat le reconnaissent par son nom et son unité."
        actions={
          <Link href={retour.href} className="text-sm text-muted hover:text-fg max-sm:hidden">
            ← {retour.label}
          </Link>
        }
      />
      <Card>
        <ProductForm
          unitLocked={false}
          units={PURCHASE_UNITS}
          categories={productCategories()}
          suppliers={suppliers.map((x) => ({ id: x.id, name: x.name }))}
          families={vocab.families}
          zones={vocab.zones}
          initial={{
            name: "",
            unit: "kg",
            category: "food",
            family: "",
            storageZone: "",
            packLabel: "",
            packSize: "",
            defaultSupplierId: "",
            supplierRef: "",
            catalogPriceHt: "",
          }}
        />
      </Card>
    </>
  );
}
