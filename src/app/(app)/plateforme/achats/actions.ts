"use server";
import { notFound } from "next/navigation";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requestMeta, requirePage } from "@/lib/auth/session";
import { BASE_ACHATS_ACTIVE } from "@/lib/purchasing/central";
import { PlatformAccessError, PlatformActionError } from "@/lib/services/platform/platform";
import {
  type CatalogItemInput,
  type CatalogSupplierInput,
  createCatalogItem,
  createCatalogSupplier,
  deleteCatalogOffer,
  deleteCatalogSupplier,
  listCatalog,
  saveCatalogOffer,
  setCatalogOfferRestaurants,
  setOfferHiddenRestaurants,
  setSupplierHiddenRestaurants,
  setSupplierForAccount,
  setAccountOfferPrice,
  setCatalogSupplierHidden,
  updateCatalogSupplier,
  deleteCatalogItem,
  importCatalog,
  platformPurchasingRole,
  setCatalogItemHidden,
  setCatalogItemsFamily,
  setCatalogManager,
  fillCatalogVat,
  updateCatalogItem,
} from "@/lib/services/platform/platform-catalog";
import { setFamilyIcon } from "@/lib/services/platform/platform-family-icons";
import type { FormState } from "@/components/ui/action-form";

/** Chaque action relit le droit en base (super-administrateur ou responsable des achats) ; sinon « introuvable ». */
async function manager() {
  const s = await requirePage();
  // Base Achats retirée (v0.336) : plus aucune action, données gardées.
  if (!BASE_ACHATS_ACTIVE || !(await platformPurchasingRole(s.user.id))) notFound();
  return { userId: s.user.id, meta: { ip: (await requestMeta()).ip } };
}
function fail(e: unknown): FormState {
  if (e instanceof PlatformAccessError) notFound();
  if (e instanceof PlatformActionError) return { status: "error", message: e.message };
  if (e instanceof ZodError) return { status: "error", message: e.issues[0]?.message ?? "Saisie invalide." };
  console.error("[base achats]", e);
  return { status: "error", message: "Erreur technique : rien n'a été modifié." };
}
const done = (message: string): FormState => {
  revalidatePath("/plateforme/achats");
  return { status: "success", message };
};
const values = (f: FormData): CatalogItemInput => ({
  name: String(f.get("name") ?? ""),
  unit: String(f.get("unit") ?? "") as CatalogItemInput["unit"],
  category: String(f.get("category") ?? "food") as CatalogItemInput["category"],
  family: String(f.get("family") ?? ""),
  packLabel: String(f.get("packLabel") ?? ""),
  packSize: String(f.get("packSize") ?? ""),
  vatRate: f.has("vatRate") ? String(f.get("vatRate") ?? "") : undefined,
});
const restos = (n: number) => (n ? ` ${n} restaurant${n > 1 ? "s" : ""} mis à jour.` : "");

export async function createCatalogItemAction(_p: FormState, f: FormData): Promise<FormState> {
  const a = await manager();
  try {
    const r = await createCatalogItem(a.userId, values(f), a.meta);
    return done(`Produit ajouté à la base.${restos(r.restaurants)}`);
  } catch (e) {
    return fail(e);
  }
}
export async function updateCatalogItemAction(_p: FormState, f: FormData): Promise<FormState> {
  const a = await manager();
  try {
    const r = await updateCatalogItem(a.userId, String(f.get("id") ?? ""), values(f), a.meta);
    return done(`Produit modifié.${restos(r.restaurants)}`);
  } catch (e) {
    return fail(e);
  }
}
export async function setCatalogItemHiddenAction(_p: FormState, f: FormData): Promise<FormState> {
  const a = await manager();
  const hidden = f.get("hidden") === "1";
  try {
    await setCatalogItemHidden(a.userId, String(f.get("id") ?? ""), hidden, a.meta);
    return done(hidden ? "Masqué : plus proposé aux nouveaux abonnés." : "De nouveau proposé aux nouveaux abonnés.");
  } catch (e) {
    return fail(e);
  }
}
export async function deleteCatalogItemAction(_p: FormState, f: FormData): Promise<FormState> {
  const a = await manager();
  try {
    const r = await deleteCatalogItem(a.userId, String(f.get("id") ?? ""), a.meta);
    return done(
      `Produit supprimé de la base.${r.restaurants ? ` Retiré chez ${r.restaurants} restaurant${r.restaurants > 1 ? "s" : ""} qui ne l'utilisaient pas.` : ""}`,
    );
  } catch (e) {
    return fail(e);
  }
}
export async function importCatalogAction(_p: FormState, f: FormData): Promise<FormState> {
  const a = await manager();
  const list = f
    .getAll("files")
    .filter((x): x is File => x instanceof File && x.size > 0)
    .slice(0, 5);
  if (!list.length)
    return { status: "error", message: "Choisissez au moins un fichier (export produits, références ou articles)." };
  if (list.some((x) => x.size > 10 * 1024 * 1024))
    return { status: "error", message: "Fichier trop lourd (10 Mo au plus)." };
  try {
    const files = await Promise.all(
      list.map(async (x) => ({ name: x.name, bytes: new Uint8Array(await x.arrayBuffer()) })),
    );
    const r = await importCatalog(
      a.userId,
      files,
      { replace: f.get("replace") === "1", fileName: list.map((x) => x.name).join(" + ") },
      a.meta,
    );
    const pl = (n: number, w: string) => `${n} ${w}${n > 1 ? "s" : ""}`;
    return done(
      `Produits : ${r.created} ajoutés, ${r.updated} mis à jour, ${r.removed} supprimés. Fournisseurs : ${r.suppliersCreated} ajoutés, ${r.suppliersUpdated} mis à jour. Prix : ${r.pricesCreated} ajoutés, ${r.pricesUpdated} mis à jour, ${r.pricesRemoved} retirés. Restaurants : ${pl(r.restaurantsAdded, "ajout")}, ${pl(r.restaurantsUpdated, "mise")} à jour, ${pl(r.restaurantsRemoved, "retrait")}.${r.skipped.length ? ` Ignorés (fiche invalide) : ${r.skipped.slice(0, 5).join(", ")}${r.skipped.length > 5 ? "…" : ""}.` : ""}`,
    );
  } catch (e) {
    return fail(e);
  }
}
export async function setCatalogManagerAction(_p: FormState, f: FormData): Promise<FormState> {
  const a = await manager();
  const on = f.get("on") === "1";
  try {
    await setCatalogManager(a.userId, String(f.get("email") ?? ""), on, a.meta);
    return done(
      on ? "Responsable des achats ajouté : il gère la base Achats, rien d'autre." : "Accès à la base Achats retiré.",
    );
  } catch (e) {
    return fail(e);
  }
}

/* ───────────── Fournisseurs et prix (v0.227) ───────────── */

const text = (f: FormData, k: string) => String(f.get(k) ?? "");
function supplierValues(f: FormData): CatalogSupplierInput {
  let mode = text(f, "deliveryFeeMode") || "none";
  let tiers: { from: string; fee: string }[] | null = null;
  try {
    tiers = mode === "tiers" ? JSON.parse(text(f, "deliveryFeeTiers") || "[]") : null;
  } catch {
    tiers = null;
  }
  // « Montant fixe, offerts à partir de… » (v0.300) = deux paliers : le montant jusqu'au seuil, puis 0 €.
  if (mode === "free_from") {
    const amount = text(f, "deliveryFeeFixed").trim(),
      from = text(f, "deliveryFeeFreeFrom").trim();
    if (!amount) throw new PlatformActionError("Indiquez le montant des frais de livraison.");
    if (!from) throw new PlatformActionError("Indiquez à partir de quel montant HT la livraison est offerte.");
    mode = "tiers";
    tiers = [
      { from: "0", fee: amount },
      { from, fee: "0" },
    ];
  }
  return {
    name: text(f, "name"),
    family: text(f, "family"),
    defaultCategory: (text(f, "defaultCategory") || "food") as CatalogSupplierInput["defaultCategory"],
    orderEmail: text(f, "orderEmail"),
    email: text(f, "email"),
    phone: text(f, "phone"),
    siret: text(f, "siret"),
    addressLine: text(f, "addressLine"),
    postalCode: text(f, "postalCode"),
    city: text(f, "city"),
    minOrderHt: text(f, "minOrderHt"),
    orderCutoff: text(f, "orderCutoff"),
    leadTimeDays: text(f, "leadTimeDays"),
    deliveryDays: f.getAll("deliveryDays").map(String),
    deliveryFeeMode: mode as CatalogSupplierInput["deliveryFeeMode"],
    deliveryFeeFixed: text(f, "deliveryFeeFixed"),
    deliveryFeeTiers: tiers,
    orderNote: text(f, "orderNote"),
  };
}
export async function createCatalogSupplierAction(_p: FormState, f: FormData): Promise<FormState> {
  const a = await manager();
  try {
    const r = await createCatalogSupplier(a.userId, supplierValues(f), a.meta);
    return done(`Fournisseur ajouté à la base.${restos(r.restaurants)}`);
  } catch (e) {
    return fail(e);
  }
}
export async function updateCatalogSupplierAction(_p: FormState, f: FormData): Promise<FormState> {
  const a = await manager();
  try {
    const r = await updateCatalogSupplier(a.userId, text(f, "id"), supplierValues(f), a.meta);
    return done(`Fiche modifiée.${restos(r.restaurants)}`);
  } catch (e) {
    return fail(e);
  }
}
export async function setCatalogSupplierHiddenAction(_p: FormState, f: FormData): Promise<FormState> {
  const a = await manager();
  const hidden = f.get("hidden") === "1";
  try {
    await setCatalogSupplierHidden(a.userId, text(f, "id"), hidden, a.meta);
    return done(hidden ? "Masqué : plus proposé aux nouveaux abonnés." : "De nouveau proposé aux nouveaux abonnés.");
  } catch (e) {
    return fail(e);
  }
}
/** Pastille d'un établissement sur un fournisseur (v0.302) : l'utilise ou non. */
export async function setSupplierForAccountAction(_p: FormState, f: FormData): Promise<FormState> {
  const a = await manager();
  const use = f.get("use") === "1";
  try {
    await setSupplierForAccount(a.userId, text(f, "id"), text(f, "org"), use, a.meta);
    return done(
      use
        ? "Fournisseur ajouté à cet établissement, avec ses prix."
        : "Fournisseur retiré de cet établissement (historique gardé).",
    );
  } catch (e) {
    return fail(e);
  }
}
/** Prix propre à un établissement (v0.302) ; vide = prix de la base. */
export async function setAccountOfferPriceAction(_p: FormState, f: FormData): Promise<FormState> {
  const a = await manager();
  try {
    await setAccountOfferPrice(a.userId, text(f, "id"), text(f, "org"), { priceHt: text(f, "priceHt") }, a.meta);
    return done(
      text(f, "priceHt").trim()
        ? "Prix de cet établissement enregistré."
        : "Cet établissement suit de nouveau le prix de la base.",
    );
  } catch (e) {
    return fail(e);
  }
}
export async function deleteCatalogSupplierAction(_p: FormState, f: FormData): Promise<FormState> {
  const a = await manager();
  try {
    const r = await deleteCatalogSupplier(a.userId, text(f, "id"), a.meta);
    return done(
      `Fournisseur supprimé de la base.${r.restaurants ? ` Archivé chez ${r.restaurants} restaurant${r.restaurants > 1 ? "s" : ""} qui ne l'utilisaient pas.` : ""}`,
    );
  } catch (e) {
    return fail(e);
  }
}
/** Prix : le produit est choisi par son libellé « Nom · unité » (liste de suggestions), retrouvé ici. */
export async function saveCatalogOfferAction(_p: FormState, f: FormData): Promise<FormState> {
  const a = await manager();
  try {
    let itemId = text(f, "itemId");
    if (!itemId) {
      const label = text(f, "item").trim().toLowerCase();
      const found = (await listCatalog(a.userId)).items.find(
        (i) => `${i.name} · ${i.unit}`.toLowerCase() === label || i.name.toLowerCase() === label,
      );
      if (!found)
        return {
          status: "error",
          message: "Produit introuvable dans la base : choisissez-le dans la liste (ou ajoutez-le d'abord).",
        };
      itemId = found.id;
    }
    const id = text(f, "id") || null;
    const r = await saveCatalogOffer(
      a.userId,
      id,
      {
        supplierId: text(f, "supplierId"),
        itemId,
        supplierRef: text(f, "supplierRef"),
        priceHt: text(f, "priceHt"),
        contentQuantity: text(f, "contentQuantity"),
        packLabel: text(f, "packLabel"),
        label: text(f, "label"),
        netQuantity: text(f, "netQuantity"),
        netUnit: text(f, "netUnit"),
      },
      a.meta,
    );
    return done(`${id ? "Prix modifié" : "Prix ajouté"}.${restos(r.restaurants)}`);
  } catch (e) {
    return fail(e);
  }
}
/** Restaurants qui peuvent utiliser ce prix (v0.259) : tous, ou seulement ceux cochés. */
export async function setCatalogOfferRestaurantsAction(_p: FormState, f: FormData): Promise<FormState> {
  const a = await manager();
  try {
    const r = await setCatalogOfferRestaurants(
      a.userId,
      text(f, "id"),
      { restricted: f.get("mode") === "choisis", organizationIds: f.getAll("org").map(String) },
      a.meta,
    );
    const changes = [r.added ? `ajouté chez ${r.added}` : "", r.removed ? `retiré chez ${r.removed}` : ""]
      .filter(Boolean)
      .join(", ");
    return done(
      `${r.restricted ? `Réservé à ${r.restaurants} restaurant${r.restaurants > 1 ? "s" : ""}` : "Ouvert à tous les restaurants"}.${changes ? ` Prix ${changes}.` : ""}`,
    );
  } catch (e) {
    return fail(e);
  }
}
/** Restaurants pour lesquels ce prix est masqué dans Commander (v0.262), depuis Mercuriales › Références fournisseurs. */
export async function setOfferHiddenRestaurantsAction(_p: FormState, f: FormData): Promise<FormState> {
  const a = await manager();
  try {
    const r = await setOfferHiddenRestaurants(a.userId, text(f, "id"), f.getAll("org").map(String), a.meta);
    revalidatePath("/achats", "layout");
    return done(
      r.hidden
        ? `Masqué pour ${r.hidden} restaurant${r.hidden > 1 ? "s" : ""} sur ${r.total}, proposé aux autres.`
        : "Proposé à tous les restaurants.",
    );
  } catch (e) {
    return fail(e);
  }
}
/** Propose un taux de TVA aux produits de la base qui n'en ont pas (v0.290). */
export async function fillCatalogVatAction(_p: FormState): Promise<FormState> {
  const a = await manager();
  try {
    const r = await fillCatalogVat(a.userId, a.meta);
    revalidatePath("/plateforme/achats");
    revalidatePath("/stocks", "layout");
    revalidatePath("/achats", "layout");
    const parts = Object.entries(r.byRate).map(
      ([rate, n]) => `${n} à ${rate === "0.0550" ? "5,5" : rate === "0.2000" ? "20" : rate} %`,
    );
    return done(
      r.filled
        ? `TVA proposée pour ${r.filled} produit${r.filled > 1 ? "s" : ""} (${parts.join(", ")}), reportée chez ${r.restaurants} produit${r.restaurants > 1 ? "s" : ""} des restaurants.`
        : "Tous les produits ont déjà un taux.",
    );
  } catch (e) {
    return fail(e);
  }
}
/** Restaurants pour lesquels ce fournisseur de la base est masqué (v0.288), depuis Fournisseurs. */
export async function setSupplierHiddenRestaurantsAction(_p: FormState, f: FormData): Promise<FormState> {
  const a = await manager();
  try {
    const r = await setSupplierHiddenRestaurants(a.userId, text(f, "id"), f.getAll("org").map(String), a.meta);
    revalidatePath("/fournisseurs", "layout");
    revalidatePath("/achats", "layout");
    return done(
      r.hidden
        ? `Masqué pour ${r.hidden} restaurant${r.hidden > 1 ? "s" : ""} sur ${r.total}, visible pour les autres.`
        : "Visible pour tous les restaurants.",
    );
  } catch (e) {
    return fail(e);
  }
}
export async function deleteCatalogOfferAction(_p: FormState, f: FormData): Promise<FormState> {
  const a = await manager();
  try {
    const r = await deleteCatalogOffer(a.userId, text(f, "id"), a.meta);
    return done(
      `Prix retiré de la base.${r.restaurants ? ` Retiré chez ${r.restaurants} restaurant${r.restaurants > 1 ? "s" : ""} qui ne l'avaient pas changé.` : ""}`,
    );
  } catch (e) {
    return fail(e);
  }
}

/**
 * Photos sans fond (v0.239) : trouve d'abord la photo de chaque produit de la base qui n'en a pas encore, puis retire le fond
 * des photos gardées, par lots d'environ 45 secondes (le bouton se relance tant qu'il en reste).
 */
export async function cutoutPhotosAction(_p: FormState): Promise<FormState> {
  const a = await manager();
  const { cutoutAvailable, removeBackground } = await import("@/lib/images/cutout");
  if (!cutoutAvailable())
    return {
      status: "error",
      message: "Le détourage n'est pas installé sur ce serveur (modèle absent) : rien n'a été modifié.",
    };
  try {
    const { findProductPhoto } = await import("@/lib/services/purchasing/product-photos");
    const { productPhotoStore, cutoutPendingPhotos, cutoutStats } =
      await import("@/lib/services/purchasing/product-photo-store");
    const { productPhotoWord } = await import("@/lib/purchasing/product-images");
    const { items } = await listCatalog(a.userId);
    const words = [...new Set(items.map((i) => productPhotoWord(i.name, i.family)).filter((w): w is string => !!w))];
    const start = Date.now();
    for (const w of words) {
      if (Date.now() - start > 15_000) break;
      await findProductPhoto(w, fetch, Date.now(), productPhotoStore).catch(() => null);
    }
    const r = await cutoutPendingPhotos(removeBackground, 45_000);
    const st = await cutoutStats();
    revalidatePath("/", "layout");
    const parts = [
      `${r.done} photo${r.done > 1 ? "s" : ""} détourée${r.done > 1 ? "s" : ""}`,
      r.kept
        ? `${r.kept} gardée${r.kept > 1 ? "s" : ""} telle${r.kept > 1 ? "s" : ""} quelle${r.kept > 1 ? "s" : ""} (produit mal reconnu)`
        : null,
      r.failed ? `${r.failed} en erreur` : null,
    ]
      .filter(Boolean)
      .join(", ");
    return {
      status: r.failed && !r.done ? "error" : "success",
      message: `${parts}. ${st.left ? `Il en reste ${st.left} : relancez le bouton.` : "Toutes les photos sont traitées."}`,
    };
  } catch (e) {
    return fail(e);
  }
}

/** Icône d'une famille de produits (v0.308) : enregistrée dès le choix, visible chez tous les restaurants. */
export async function setFamilyIconAction(_p: FormState, f: FormData): Promise<FormState> {
  const a = await manager();
  try {
    await setFamilyIcon(a.userId, { family: String(f.get("family") ?? ""), icon: String(f.get("icon") ?? "") }, a.meta);
    revalidatePath("/achats/catalogue");
    revalidatePath("/achats/mercuriales");
    return done(f.get("icon") ? "Icône enregistrée." : "Icône automatique rétablie.");
  } catch (e) {
    return fail(e);
  }
}

/** Ranger les produits cochés dans une même famille (v0.315). */
export async function setCatalogItemsFamilyAction(_p: FormState, f: FormData): Promise<FormState> {
  const a = await manager();
  const ids = f.getAll("ids").map(String);
  try {
    const r = await setCatalogItemsFamily(a.userId, ids, String(f.get("family") ?? ""), a.meta);
    revalidatePath("/achats/catalogue");
    return done(
      `${r.changed} produit${r.changed > 1 ? "s" : ""} rangé${r.changed > 1 ? "s" : ""} dans « ${r.family ?? "Sans famille"} ».${restos(r.restaurants)}`,
    );
  } catch (e) {
    return fail(e);
  }
}
