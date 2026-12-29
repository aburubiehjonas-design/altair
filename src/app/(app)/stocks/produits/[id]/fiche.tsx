/** Produit : fiche à modifier et archivage. */
import { PhoneFold } from "@/components/ui/phone-fold";
import { FormPending } from "@/components/ui/form-pending";
import { productCategories } from "@/lib/stock/inventory-groups";
import { PURCHASE_UNITS } from "@/lib/services/purchasing/purchases-commun";
import { formatUnitPrice } from "@/lib/finance";
import { Button, Card, CardTitle } from "@/components/ui/primitives";
import { ProductForm } from "../../product-forms";
import { archiveProductAction } from "../../product-actions";
import { AskForm } from "@/components/ui/ask-form";
import { dec, type Article } from "./commun";

/** Repliée au téléphone, ouverte d'office quand le prix manque. */
export function FicheProduit({
  item,
  used,
  suppliers,
  vocab,
  canDelete,
  archiveQuestion,
  priced,
  openAllergens,
}: {
  item: Article;
  /** Déjà utilisé : changer son unité demande une confirmation. */ used: boolean;
  suppliers: { id: string; name: string }[];
  vocab: { families: string[]; zones: string[] };
  canDelete: boolean;
  archiveQuestion: string | null;
  priced: boolean;
  openAllergens: boolean;
}) {
  return (
    <Card>
      <CardTitle
        action={!canDelete && !item.archivedAt ? undefined : <Archiver item={item} question={archiveQuestion} />}
      >
        Fiche produit
      </CardTitle>
      <PhoneFold label="Voir et modifier la fiche" open={openAllergens || (!item.catalogPriceHt && !priced)}>
        <ProductForm
          unitLocked={used}
          openAllergens={openAllergens}
          units={PURCHASE_UNITS}
          categories={productCategories(item.category)}
          suppliers={suppliers}
          families={vocab.families}
          zones={vocab.zones}
          initial={{
            id: item.id,
            name: item.name,
            unit: item.unit,
            category: item.category,
            family: item.family ?? "",
            storageZone: item.storageZone ?? "",
            packLabel: item.packLabel ?? "",
            packSize: dec(item.packSize),
            netQuantity: dec(item.netQuantity),
            netUnit: item.netUnit ?? "",
            defaultSupplierId: item.defaultSupplierId ?? "",
            supplierRef: item.supplierRef ?? "",
            vatRate: item.vatRate,
            barcode: item.barcode ?? "",
            catalogPriceHt: item.catalogPriceHt
              ? formatUnitPrice(item.catalogPriceHt).replace(/\s?€$/, "").replace(/\s/g, "")
              : "",
            allergens: item.allergens,
            allergenTraces: item.allergenTraces,
            allergensVerified: !!item.allergensVerifiedAt,
          }}
        />
      </PhoneFold>
    </Card>
  );
}

/** Archiver (avec question si le produit sert encore) ou restaurer. */
function Archiver({ item, question }: { item: Article; question: string | null }) {
  return question ? (
    <AskForm action={archiveProductAction} message={question} confirmLabel="Oui, archiver" data-archive-used>
      <input type="hidden" name="id" value={item.id} />
      <input type="hidden" name="archived" value="1" />
      <Button type="submit" variant="secondary" size="sm">
        Archiver
      </Button>
    </AskForm>
  ) : (
    <form action={archiveProductAction}>
      <FormPending />
      <input type="hidden" name="id" value={item.id} />
      <input type="hidden" name="archived" value={item.archivedAt ? "0" : "1"} />
      <Button type="submit" variant="secondary" size="sm">
        {item.archivedAt ? "Restaurer" : "Archiver"}
      </Button>
    </form>
  );
}
