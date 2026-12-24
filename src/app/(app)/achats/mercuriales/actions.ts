"use server";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { SharedSettingError } from "@/lib/services/core/scope";
import { PRODUCT_CATEGORIES } from "@/lib/stock/inventory-groups";
import { SupplierOfferError, bulkOffers, type OfferBulkOp } from "@/lib/services/purchasing/supplier-offers";
import { asOptionalText, asTexts } from "@/lib/web/action-args";

export type OfferBulkState = { ok: true; message: string } | { ok: false; error: string };
const plural = (n: number, one: string, many: string) => `${n.toLocaleString("fr-FR")} ${n > 1 ? many : one}`;

/** Références cochées dans Mercuriales (v0.425) : masquer, afficher, supprimer, changer de catégorie ou de type, en un clic. */
export async function bulkOffersAction(
  ids: string[],
  kind: OfferBulkOp["kind"],
  value?: string,
): Promise<OfferBulkState> {
  value = asOptionalText(value);
  ids = asTexts(ids);
  const s = await requirePage("purchases.view");
  const op: OfferBulkOp | null =
    kind === "hide" || kind === "show" || kind === "delete"
      ? { kind }
      : kind === "family"
        ? { kind, family: String(value ?? "") }
        : kind === "category"
          ? { kind, category: String(value ?? "") }
          : null;
  if (!op) return { ok: false, error: "Action non reconnue : rechargez la page, puis recommencez." };
  try {
    const r = await bulkOffers(s.ctx, (ids ?? []).map(String), op);
    revalidatePath("/achats", "layout");
    revalidatePath("/fournisseurs", "layout");
    revalidatePath("/stocks/produits", "layout");
    const refs = plural(r.offers, "référence", "références");
    const prods = plural(r.products, "produit", "produits");
    const label = PRODUCT_CATEGORIES.find((c) => c.code === r.value)?.label;
    const message =
      op.kind === "hide"
        ? `${refs} masquée${r.offers > 1 ? "s" : ""} dans Commandes.`
        : op.kind === "show"
          ? `${refs} de nouveau proposée${r.offers > 1 ? "s" : ""} dans Commandes.`
          : op.kind === "delete"
            ? `${refs} supprimée${r.offers > 1 ? "s" : ""} (commandes et factures passées conservées).`
            : op.kind === "family"
              ? `${prods} rangé${r.products > 1 ? "s" : ""} ${r.value ? `dans « ${r.value} »` : "sans catégorie"}.`
              : `${prods} passé${r.products > 1 ? "s" : ""} en « ${label ?? r.value} ».`;
    return { ok: true, message };
  } catch (e) {
    if (e instanceof SupplierOfferError || e instanceof PermissionDeniedError)
      return {
        ok: false,
        error:
          e instanceof PermissionDeniedError && !(e instanceof SharedSettingError)
            ? "Votre accès ne permet pas cette modification. Demandez à la direction."
            : e.message,
      };
    console.error("[mercuriales] action en lot", e);
    return { ok: false, error: "Modification impossible pour le moment. Réessayez." };
  }
}
