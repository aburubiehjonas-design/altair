"use server";
import { uneSeuleFois } from "@/lib/web/une-seule-fois";
import { changedByOther } from "@/lib/services/core/edit-conflict";
import { quietAction } from "@/lib/actions/quiet";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { itemOpenOrdersText } from "@/lib/services/purchasing/supplier-usage";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { SharedSettingError } from "@/lib/services/core/scope";
import { DomainError } from "@/lib/errors";
import { FinancialInputError } from "@/lib/finance";
import { PurchaseError } from "@/lib/services/purchasing/purchases-commun";
import { cancelInvoice, createInvoice, type InvoiceInput } from "@/lib/services/purchasing/purchases";
import {
  createSupplier,
  sameNameSupplier,
  setSupplierArchived,
  updateSupplier,
} from "@/lib/services/purchasing/purchases-fournisseurs";
import { champsInchanges } from "@/lib/web/saisie-fusion";
import { savePurchaseControl } from "@/lib/services/purchasing/purchase-settings";
import { deleteProduct } from "@/lib/services/purchasing/products";
import {
  archiveOffer,
  archiveSupplierOffers,
  saveOffer,
  setOfferHidden,
} from "@/lib/services/purchasing/supplier-offers";
import { asForm } from "@/lib/web/action-args";

export type ActionState = {
  status: "idle" | "success" | "error";
  message: string | null;
  fieldErrors: Record<string, string>;
};
const idle: ActionState = { status: "idle", message: null, fieldErrors: {} };

function toError(e: unknown, scope: string): ActionState {
  if (e instanceof ZodError) {
    const fieldErrors: Record<string, string> = {};
    for (const i of e.issues) fieldErrors[i.path.join(".") || "form"] ??= i.message;
    return {
      status: "error",
      message:
        "Le formulaire contient des erreurs : " + [...new Set(Object.values(fieldErrors))].slice(0, 3).join(" · "),
      fieldErrors,
    };
  }
  if (e instanceof PurchaseError || e instanceof FinancialInputError || e instanceof PermissionDeniedError)
    return { status: "error", message: e.message, fieldErrors: {} };
  console.error(`[${scope}]`, e);
  return {
    status: "error",
    message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant.",
    fieldErrors: {},
  };
}

const SUPPLIER_FIELDS = [
  "name",
  "siret",
  "vatNumber",
  "contactName",
  "email",
  "orderEmail",
  "customerRef",
  "family",
  "orderNote",
  "phone",
  "addressLine",
  "postalCode",
  "city",
  "paymentTermsDays",
  "defaultCategory",
  "notes",
  "minOrderHt",
  "minOrderUnit",
  "orderCutoff",
  "leadTimeDays",
  "deliveryFeeMode",
  "deliveryFeeFixed",
  "deliveryFeePercent",
] as const;
const supplierValues = (f: FormData) => {
  const from = f.getAll("tierFrom").map(String),
    fee = f.getAll("tierFee").map(String);
  return {
    ...Object.fromEntries(SUPPLIER_FIELDS.map((k) => [k, String(f.get(k) ?? "")])),
    deliveryFeeTiers: from.map((v, i) => ({ from: v, fee: fee[i] ?? "" })),
    deliveryDays: f.getAll("deliveryDays").map(String),
  };
};

export async function createSupplierAction(_p: ActionState, f: FormData): Promise<ActionState> {
  f = asForm(f);
  const s = await requirePage("purchases.manage");
  return uneSeuleFois(f, s.ctx.userId, async () => {
    let id: string;
    try {
      const same = await sameNameSupplier(s.ctx, String(f.get("name") ?? ""));
      if (same)
        return {
          ...idle,
          status: "error",
          message: same.archivedAt
            ? `« ${same.name} » existe déjà dans vos fournisseurs archivés : réactivez sa fiche, ou donnez un autre nom.`
            : `« ${same.name} » existe déjà : ouvrez sa fiche dans la liste, ou donnez un autre nom à celui-ci.`,
        };
      id = (await createSupplier(s.ctx, supplierValues(f) as never)).id;
    } catch (e) {
      return toError(e, "fournisseurs");
    }
    revalidatePath("/fournisseurs");
    redirect(`/fournisseurs/${id}?cree=1`);
  });
}

export async function updateSupplierAction(_p: ActionState, f: FormData): Promise<ActionState> {
  f = asForm(f);
  const s = await requirePage("purchases.manage");
  try {
    const other = await changedByOther(
      s.ctx,
      { entityType: "supplier", entityId: String(f.get("id") ?? ""), action: "supplier.update" },
      f,
    );
    if (other) return { ...idle, status: "error", message: other };
    const jours = f.getAll("deliveryDays").map(Number);
    f.set("joursLivraison", jours.sort((a, b) => a - b).join(","));
    const inchanges = new Set([...champsInchanges(f)].map((k) => (k === "joursLivraison" ? "deliveryDays" : k)));
    await updateSupplier(s.ctx, String(f.get("id") ?? ""), supplierValues(f) as never, undefined, inchanges);
    revalidatePath("/fournisseurs", "layout");
    return { ...idle, status: "success", message: "Fiche fournisseur enregistrée." };
  } catch (e) {
    return toError(e, "fournisseurs");
  }
}

export async function archiveSupplierAction(f: FormData): Promise<void> {
  f = asForm(f);
  return quietAction("archiveSupplierAction", async () => {
    const s = await requirePage("purchases.manage");
    const id = String(f.get("id") ?? "");
    await setSupplierArchived(s.ctx, id, f.get("archived") === "1");
    revalidatePath("/fournisseurs", "layout");
  });
}

export async function createInvoiceAction(_p: ActionState, f: FormData): Promise<ActionState> {
  f = asForm(f);
  const s = await requirePage("purchases.manage");
  let payload: InvoiceInput;
  try {
    payload = JSON.parse(String(f.get("payload") ?? "{}")) as InvoiceInput;
  } catch {
    return { status: "error", message: "Formulaire illisible : rechargez la page.", fieldErrors: {} };
  }
  let id: string;
  try {
    id = (await createInvoice(s.ctx, payload)).id;
  } catch (e) {
    return toError(e, "achats");
  }
  revalidatePath("/", "layout");
  redirect(`/achats/factures/${id}?cree=1`);
}

export async function cancelInvoiceAction(_p: ActionState, f: FormData): Promise<ActionState> {
  f = asForm(f);
  const s = await requirePage("purchases.cancel");
  try {
    await cancelInvoice(s.ctx, { id: String(f.get("id") ?? ""), reason: String(f.get("reason") ?? "") });
  } catch (e) {
    return toError(e, "achats");
  }
  revalidatePath("/", "layout");
  return { ...idle, status: "success", message: "Facture annulée. Elle reste consultable avec son motif." };
}

/* ───────────── Achats rentables (v0.85) : seuils d'achat et offres fournisseurs ───────────── */

type FormState = { status: "idle" | "success" | "error"; message: string | null };
const formError = (e: unknown, scope: string): FormState => {
  if (e instanceof ZodError)
    return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof SharedSettingError) return { status: "error", message: e.message };
  if (e instanceof PermissionDeniedError)
    return { status: "error", message: "Votre accès ne permet pas de changer ce réglage. Demandez à la direction." };
  if (e instanceof DomainError || e instanceof FinancialInputError) return { status: "error", message: e.message };
  console.error(`[${scope}]`, e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
};

/** Seuils d'achat de l'organisation (establishmentId vide) ou d'un établissement. Champs vides = hériter. */
export async function savePurchaseControlAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("purchases.manage");
  try {
    await savePurchaseControl(
      s.ctx,
      {
        establishmentId: String(f.get("establishmentId") ?? ""),
        riseThresholdPct: String(f.get("riseThresholdPct") ?? ""),
        riseWindowDays: String(f.get("riseWindowDays") ?? ""),
        receptionTolerancePct: String(f.get("receptionTolerancePct") ?? ""),
        priceTolerancePct: String(f.get("priceTolerancePct") ?? ""),
        requireCustomerRef: String(f.get("requireCustomerRef") ?? ""),
      },
      undefined,
      champsInchanges(f),
    );
  } catch (e) {
    return formError(e, "seuils d'achat");
  }
  revalidatePath("/", "layout");
  return { status: "success", message: "Seuils d'achat enregistrés." };
}

export async function saveOfferAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("purchases.manage");
  const autre = await changedByOther(
    s.ctx,
    { entityType: "supplier_offer", entityId: String(f.get("id") ?? ""), action: "supplier_offer.update" },
    f,
  );
  if (autre) return { status: "error", message: autre };
  const keys = [
    "id",
    "itemId",
    "supplierId",
    "supplierRef",
    "label",
    "priceHt",
    "contentQuantity",
    "contentUnit",
    "priceDate",
  ] as const;
  try {
    const input: Record<string, string> = Object.fromEntries(keys.map((k) => [k, String(f.get(k) ?? "")]));
    if (f.has("packLabel")) input.packLabel = String(f.get("packLabel") ?? "");
    // Nature et motif du prix (audit Achats du 20/12/2026, lot 2).
    if (f.has("priceKind")) input.priceKind = String(f.get("priceKind") ?? "");
    if (f.has("priceReason")) input.priceReason = String(f.get("priceReason") ?? "");
    // Fiche produit (v0.417) : prix à l'unité ou au colis, et unités par colis.
    if (f.has("priceMode")) {
      input.priceMode = String(f.get("priceMode"));
      input.packCount = String(f.get("packCount") ?? "");
    }
    await saveOffer(s.ctx, input as never, undefined, champsInchanges(f));
  } catch (e) {
    return formError(e, "offres fournisseurs");
  }
  revalidatePath("/achats", "layout");
  revalidatePath("/fournisseurs", "layout");
  revalidatePath("/stocks/produits", "layout");
  return { status: "success", message: "Offre enregistrée." };
}

export async function archiveOfferAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("purchases.manage");
  try {
    await archiveOffer(s.ctx, String(f.get("id") ?? ""));
  } catch (e) {
    return formError(e, "offres fournisseurs");
  }
  revalidatePath("/achats", "layout");
  revalidatePath("/fournisseurs", "layout");
  revalidatePath("/stocks/produits", "layout");
  return { status: "success", message: "Offre archivée : ce produit n'est plus proposé chez ce fournisseur." };
}

/** Supprime un produit (archivé avec ses offres, historique gardé) depuis Mercuriales ou la fiche fournisseur (20/12/2026). */
export async function deleteProductAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("purchases.manage");
  const id = String(f.get("itemId") ?? "");
  let name = "",
    orders: string | null = null;
  try {
    name = (await deleteProduct(s.ctx, id)).name;
    orders = await itemOpenOrdersText(s.ctx, id);
  } catch (e) {
    return formError(e, "produits");
  }
  revalidatePath("/achats", "layout");
  revalidatePath("/fournisseurs", "layout");
  revalidatePath("/stocks/produits", "layout");
  return {
    status: "success",
    message: `« ${name} » supprimé. ${orders ? `${orders} ` : ""}Les commandes et l'historique des prix restent intacts.`,
  };
}

/** Masque (ou réaffiche) une ligne de mercuriale dans Commandes (v0.222) : le même produit reste commandable chez un autre fournisseur. */
export async function setOfferHiddenAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("purchases.manage");
  const hidden = f.get("hidden") === "1";
  try {
    await setOfferHidden(s.ctx, String(f.get("id") ?? ""), hidden);
  } catch (e) {
    return formError(e, "offres fournisseurs");
  }
  revalidatePath("/achats", "layout");
  revalidatePath("/fournisseurs", "layout");
  revalidatePath("/stocks/produits", "layout");
  return { status: "success", message: hidden ? "Masqué dans Commandes." : "De nouveau proposé dans Commandes." };
}

/** Supprime toute la mercuriale d'un fournisseur (offres archivées, historique conservé). */
export async function archiveSupplierOffersAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("purchases.manage");
  let n = 0;
  try {
    n = await archiveSupplierOffers(s.ctx, String(f.get("supplierId") ?? ""));
  } catch (e) {
    return formError(e, "offres fournisseurs");
  }
  revalidatePath("/achats", "layout");
  revalidatePath("/fournisseurs", "layout");
  return {
    status: "success",
    message: `Mercuriale supprimée : ${n} ligne${n > 1 ? "s" : ""} retirée${n > 1 ? "s" : ""} (commandes et factures passées conservées).`,
  };
}
