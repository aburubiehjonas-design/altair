"use server";
import { DomainError } from "@/lib/errors";
import { champsInchanges } from "@/lib/web/saisie-fusion";
import { changedSettings } from "@/lib/stock/changed-settings";
import { uneSeuleFois } from "@/lib/web/une-seule-fois";
import { changedByOther } from "@/lib/services/core/edit-conflict";
import { quietAction } from "@/lib/actions/quiet";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { D, FinancialInputError, Money, formatEUR } from "@/lib/finance";
import { unitCount } from "@/lib/format/quantite";
import { SharedSettingError } from "@/lib/services/core/scope";
import { SameProductInUnitError, convertItemToContentUnit } from "@/lib/services/purchasing/product-content-unit";
import { ProductError, type ProductInput } from "@/lib/services/purchasing/products-commun";
import { cancelLoss, recordLoss } from "@/lib/services/purchasing/stocks-pertes";
import {
  createProduct,
  setProductArchived,
  setProductContent,
  setProductFamily,
  updateProduct,
} from "@/lib/services/purchasing/products";
import { saveStockSettings } from "@/lib/services/purchasing/stocks-niveaux";
import { asForm, asText } from "@/lib/web/action-args";

export type ProductState = { status: "idle" | "success" | "error"; message: string | null };

function toError(e: unknown, scope: string): ProductState {
  if (e instanceof ZodError)
    return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof DomainError || e instanceof FinancialInputError) return { status: "error", message: e.message };
  console.error(`[${scope}]`, e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
}

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
const productInput = (f: FormData): ProductInput => ({
  name: str(f, "name"),
  unit: str(f, "unit") as ProductInput["unit"],
  category: str(f, "category"),
  family: str(f, "family"),
  storageZone: str(f, "storageZone"),
  packLabel: str(f, "packLabel"),
  packSize: str(f, "packSize"),
  netQuantity: f.has("netQuantity") ? str(f, "netQuantity") : undefined,
  netUnit: f.has("netQuantity") ? str(f, "netUnit") : undefined,
  defaultSupplierId: str(f, "defaultSupplierId"),
  supplierRef: str(f, "supplierRef"),
  barcode: str(f, "barcode"),
  catalogPriceHt: str(f, "catalogPriceHt"),
  vatRate: f.has("vatRate") ? str(f, "vatRate") : undefined,
  allergens: f.getAll("allergens").map(String),
  allergenTraces: f.getAll("allergenTraces").map(String),
  allergensVerified: f.has("allergensVerifiedShown") ? f.get("allergensVerified") === "1" : undefined,
});

export async function saveProductAction(_p: ProductState, f: FormData): Promise<ProductState> {
  f = asForm(f);
  const s = await requirePage("stock.manage");
  return uneSeuleFois(f, s.ctx.userId, async () => {
    const id = str(f, "id");
    let saved: string;
    let toCheck = false;
    try {
      const other = await changedByOther(
        s.ctx,
        { entityType: "purchase_item", entityId: id, action: "product.update" },
        f,
      );
      if (other) return { status: "error", message: other };
      const row = id
        ? await updateProduct(s.ctx, id, productInput(f), undefined, str(f, "uniteVue"), champsInchanges(f))
        : await createProduct(s.ctx, productInput(f));
      saved = row.id;
      toCheck = f.get("allergensVerified") === "1" && !row.allergensVerifiedAt;
    } catch (e) {
      return toError(e, "produits");
    }
    revalidatePath("/stocks", "layout");
    if (!id) redirect(`/stocks/produits/${saved}?cree=1`);
    return {
      status: "success",
      message: toCheck
        ? "Produit enregistré. Nouveau fournisseur : relisez son étiquette, puis cochez à nouveau les allergènes vérifiés."
        : "Produit enregistré.",
    };
  });
}

export async function setProductFamilyAction(_p: ProductState, f: FormData): Promise<ProductState> {
  f = asForm(f);
  const s = await requirePage("stock.manage");
  const choice = str(f, "family");
  const family = choice === "__new__" ? str(f, "newFamily") : choice;
  if (choice === "__new__" && !family.trim())
    return { status: "error", message: "Écrivez le nom de la nouvelle famille." };
  try {
    await setProductFamily(s.ctx, str(f, "id"), family);
  } catch (e) {
    return toError(e, "famille produit");
  }
  revalidatePath("/stocks", "layout");
  revalidatePath("/achats", "layout");
  return { status: "success", message: family.trim() ? `Famille : ${family.trim()}.` : "Produit sans famille." };
}

export async function archiveProductAction(f: FormData): Promise<void> {
  f = asForm(f);
  return quietAction("archiveProductAction", async () => {
    const s = await requirePage("stock.manage");
    await setProductArchived(s.ctx, str(f, "id"), str(f, "archived") === "1");
    revalidatePath("/stocks", "layout");
  });
}

/** Seuils : champs `min:<itemId>` et `target:<itemId>` pour un établissement. */
export async function saveSettingsAction(_p: ProductState, f: FormData): Promise<ProductState> {
  f = asForm(f);
  const s = await requirePage("stock.manage");
  const ids = [
    ...new Set(
      [...f.keys()].filter((k) => k.startsWith("min:") || k.startsWith("target:")).map((k) => k.split(":")[1]!),
    ),
  ];
  try {
    // Surstock : champ facultatif, absent du formulaire compact de la fiche produit (undefined = inchangé).
    const rows = ids.map((itemId) => ({
      itemId,
      minStock: str(f, `min:${itemId}`),
      targetStock: str(f, `target:${itemId}`),
      ...(f.has(`overstock:${itemId}`) ? { overstockDays: str(f, `overstock:${itemId}`) } : {}),
    }));
    const changed = changedSettings(rows, (id) => str(f, `was:${id}`));
    if (!changed.length) return { status: "success", message: "Aucun seuil changé : rien à enregistrer." };
    const n = await saveStockSettings(s.ctx, str(f, "establishmentId"), changed);
    revalidatePath("/stocks", "layout");
    return { status: "success", message: `Seuils enregistrés (${n} produit${n > 1 ? "s" : ""}).` };
  } catch (e) {
    return toError(e, "seuils");
  }
}

export async function recordLossAction(_p: ProductState, f: FormData): Promise<ProductState> {
  f = asForm(f);
  const s = await requirePage("stock.manage");
  return uneSeuleFois(f, s.ctx.userId, async () => {
    try {
      const l = await recordLoss(s.ctx, {
        establishmentId: str(f, "establishmentId"),
        itemId: str(f, "itemId"),
        lossDate: str(f, "lossDate"),
        quantity: str(f, "quantity"),
        unit: str(f, "unit"),
        packShown: str(f, "colisLu") || undefined,
        reason: str(f, "reason"),
        comment: str(f, "comment"),
      });
      revalidatePath("/stocks", "layout");
      const n = l.closedLots.length;
      const lots = n
        ? ` ${n} lot${n > 1 ? "s" : ""} périmé${n > 1 ? "s" : ""} clos automatiquement (Dates limites).`
        : "";
      return {
        status: "success",
        message:
          (l.value
            ? `Perte enregistrée : ${formatEUR(Money.of(l.value))} HT.`
            : "Perte enregistrée (sans prix connu : non valorisée).") +
          lots +
          (l.beyondStock
            ? ` Vérifiez la quantité : ${unitCount(l.beyondStock.quantity, l.beyondStock.unit)} pour ${unitCount(D.max(l.beyondStock.known, 0), l.beyondStock.unit)} en stock. En cas d'erreur, annulez la perte dans la liste.`
            : "") +
          (l.countedOn
            ? ` Le stock affiché ne change pas : l'inventaire du ${l.countedOn.split("-").reverse().join("/")} compte déjà cette journée.`
            : ""),
      };
    } catch (e) {
      return toError(e, "pertes");
    }
  });
}

export async function cancelLossAction(_p: ProductState, f: FormData): Promise<ProductState> {
  f = asForm(f);
  const s = await requirePage("stock.manage");
  let countedOn: string | null;
  try {
    ({ countedOn } = await cancelLoss(s.ctx, str(f, "id"), str(f, "reason")));
  } catch (e) {
    return toError(e, "pertes");
  }
  revalidatePath("/stocks", "layout");
  return {
    status: "success",
    message: countedOn
      ? `Perte annulée. Le stock affiché ne change pas : l'inventaire du ${countedOn.split("-").reverse().join("/")} compte déjà cette journée.`
      : "Perte annulée.",
  };
}

export type ContentState = { ok: boolean; message: string | null; content: { quantity: string; unit: string } | null };

/** Contenance d'un produit acheté à l'unité (1 bouteille = 75 cl), saisie depuis une fiche technique (v0.327). */
export async function setProductContentAction(itemId: string, quantity: string, unit: string): Promise<ContentState> {
  unit = asText(unit);
  quantity = asText(quantity);
  itemId = asText(itemId);
  const s = await requirePage("recipes.manage");
  try {
    const after = await setProductContent(s.ctx, itemId, quantity, unit);
    revalidatePath("/stocks", "layout");
    revalidatePath("/menus", "layout");
    return {
      ok: true,
      message: null,
      content:
        after.netQuantity && after.netUnit
          ? { quantity: after.netQuantity.replace(/\.?0+$/, ""), unit: after.netUnit }
          : null,
    };
  } catch (e) {
    if (e instanceof PermissionDeniedError)
      return {
        ok: false,
        message: "Seul un responsable des stocks peut indiquer la contenance d'un produit.",
        content: null,
      };
    const r = toError(e, "contenance");
    return { ok: false, message: r.message, content: null };
  }
}

/** « Compter en litres » : produit compté au fût (BIB, sac…) passé en L ou kg d'un geste (Jonas, 15/12/2026 : 3 fûts = 90 L). */
export async function convertContentUnitAction(f: FormData): Promise<void> {
  f = asForm(f);
  const s = await requirePage("stock.manage");
  const id = str(f, "id");
  let done = "1";
  try {
    await convertItemToContentUnit(s.ctx, id);
  } catch (e) {
    if (!(e instanceof ProductError || e instanceof FinancialInputError || e instanceof PermissionDeniedError)) throw e;
    done = e instanceof SharedSettingError ? "partage" : e instanceof SameProductInUnitError ? "doublon" : "erreur";
  }
  revalidatePath("/stocks", "layout");
  revalidatePath("/achats", "layout");
  redirect(`/stocks/produits/${id}?contenance=${done}`);
}
