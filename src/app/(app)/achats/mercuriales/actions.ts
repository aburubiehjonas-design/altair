"use server";
import { deNom } from "@/lib/format/lieu";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { SharedSettingError } from "@/lib/services/core/scope";
import { PRODUCT_CATEGORIES } from "@/lib/stock/inventory-groups";
import { SupplierOfferError } from "@/lib/services/purchasing/supplier-offers-commun";
import { bulkOffers, type OfferBulkOp } from "@/lib/services/purchasing/supplier-offers";
import { fillProductVat } from "@/lib/services/purchasing/product-vat-fill";
import { vatLabel } from "@/lib/purchasing/product-vat";
import { asOptionalText, asTexts } from "@/lib/web/action-args";

type FormState = { status: "idle" | "success" | "error"; message: string | null };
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
          : kind === "vat"
            ? { kind, vatRate: String(value ?? "") }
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
              : op.kind === "vat"
                ? `TVA ${deNom(prods)} : ${r.value ? vatLabel(r.value) : "à choisir"}.`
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

/** Met la TVA des produits sans taux d'après leur famille ; les taux déjà choisis ne bougent pas (Jonas, 25/12/2026). */
export async function fillProductVatAction(_p: FormState, _f: FormData): Promise<FormState> {
  const s = await requirePage("stock.manage");
  try {
    const r = await fillProductVat(s.ctx);
    revalidatePath("/achats", "layout");
    revalidatePath("/fournisseurs", "layout");
    revalidatePath("/stocks/produits", "layout");
    const left = r.unknown ? ` ${plural(r.unknown, "produit reste", "produits restent")} à choisir sur sa fiche.` : "";
    return {
      status: "success",
      message: `TVA mise sur ${plural(r.filled, "produit", "produits")}.${r.unknown > 1 ? left.replace("sa fiche", "leur fiche") : left}`,
    };
  } catch (e) {
    if (e instanceof PermissionDeniedError)
      return {
        status: "error",
        message: "Votre accès ne permet pas cette modification. Demandez à la direction.",
      };
    console.error("[mercuriales] TVA", e);
    return { status: "error", message: "Modification impossible pour le moment. Réessayez." };
  }
}
