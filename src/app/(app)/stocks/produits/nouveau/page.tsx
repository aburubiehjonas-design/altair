import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { productVocabulary } from "@/lib/services/products";
import { PURCHASE_UNITS, listSuppliers } from "@/lib/services/purchases";
import { EXPENSE_CATEGORIES } from "@/lib/finance";
import { Card, PageHeader } from "@/components/ui/primitives";
import { ProductForm } from "../../product-forms";

export const metadata: Metadata = { title: "Nouveau produit" };

export default async function NewProductPage() {
  const s = await requirePage("stock.manage");
  const [vocab, suppliers] = await Promise.all([productVocabulary(s.ctx), hasPermission(s.ctx.role, "purchases.view") ? listSuppliers(s.ctx) : []]);
  return (
    <>
      <PageHeader eyebrow="ALTAIR Stocks" title="Nouveau produit" description="Un produit est ce que vous stockez, comptez et utilisez dans vos recettes. Les factures d'achat le reconnaissent par son nom et son unité."
        actions={<Link href="/stocks" className="text-sm text-muted hover:text-fg">← Stock</Link>} />
      <Card>
        <ProductForm unitLocked={false} units={PURCHASE_UNITS} categories={EXPENSE_CATEGORIES.map((c) => ({ code: c.code, label: c.label }))}
          suppliers={suppliers.map((x) => ({ id: x.id, name: x.name }))} families={vocab.families} zones={vocab.zones}
          initial={{ name: "", unit: "kg", category: "food", family: "", storageZone: "", packLabel: "", packSize: "", defaultSupplierId: "", supplierRef: "", catalogPriceHt: "" }} />
      </Card>
    </>
  );
}
