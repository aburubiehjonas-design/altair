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
  const [vocab, suppliers] = await Promise.all([
    productVocabulary(s.ctx),
    hasPermission(s.ctx, "purchases.view") ? listSuppliers(s.ctx) : [],
  ]);
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Stocks"
        title="Nouveau produit"
        description="Un produit est ce que vous stockez, comptez et utilisez dans vos recettes. Les factures d'achat le reconnaissent par son nom et son unité."
        actions={
          <Link
            href={isCentralPurchasing(s.user) ? "/stocks" : "/achats/mercuriales"}
            className="text-sm text-muted hover:text-fg max-sm:hidden"
          >
            ← {isCentralPurchasing(s.user) ? "Stock" : "Mercuriales"}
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
