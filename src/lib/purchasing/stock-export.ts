import { orderNeed } from "@/lib/purchasing/order-need";
import { EXPENSE_CATEGORIES, type D } from "@/lib/finance";
import type { StockRow } from "@/lib/services/purchasing/stocks-niveaux";
import { csvCell as cell, csvNum as num } from "@/lib/web/csv";

const MISSING = "Donnée manquante";
const categoryLabel = (c: string) => EXPENSE_CATEGORIES.find((x) => x.code === c)?.label ?? c;

/**
 * État du stock en CSV. La référence a sa propre colonne : elle était écrite sous « Fournisseur habituel », sans le nom du
 * fournisseur, et l'import d'un inventaire ne la retrouvait pas (C03-277). `suppliers` null : pas le droit de voir les achats.
 */
export function stockCsv(
  rows: readonly StockRow[],
  suppliers: ReadonlyMap<string, string> | null,
  incoming: ReadonlyMap<string, D>,
): string {
  const head = [
    "Référence",
    "Produit",
    "Catégorie",
    "Famille",
    "Zone",
    "Unité",
    "Stock",
    "Minimum",
    "Cible",
    "En livraison",
    "À commander",
    "Prix unitaire HT",
    "Source du prix",
    "Valeur HT",
    ...(suppliers ? ["Fournisseur habituel"] : []),
    "Dernier mouvement",
  ];
  const lines = rows.map((r) =>
    [
      cell(r.item.supplierRef),
      cell(r.item.name),
      cell(categoryLabel(r.item.category)),
      cell(r.item.family),
      cell(r.item.storageZone),
      cell(r.item.unit),
      r.quantity === null ? MISSING : num(r.quantity),
      num(r.minStock),
      num(r.targetStock),
      num(incoming.get(r.item.id)),
      num(orderNeed(r.toOrder, incoming.get(r.item.id)).left),
      r.price ? num(String(r.price.price).replace(/(\.\d{2}\d*?)0+$/, "$1")) : MISSING,
      cell(r.price?.source === "reception" ? "réception" : r.price?.source),
      r.value ? num(r.value.toFixed()) : MISSING,
      ...(suppliers ? [cell(suppliers.get(r.item.defaultSupplierId ?? ""))] : []),
      (r.lastMovement ?? "").split("-").reverse().join("/"),
    ].join(";"),
  );
  return "\uFEFF" + [head.join(";"), ...lines].join("\r\n");
}
