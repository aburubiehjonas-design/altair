"use server";
import { champsInchanges } from "@/lib/web/saisie-fusion";
import { revalidatePath } from "next/cache";
import { requestMeta, requirePage } from "@/lib/auth/session";
import { CustomerRefError, setSupplierCustomerRefs } from "@/lib/services/purchasing/supplier-customer-refs";
import type { FormState } from "@/components/ui/action-form";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import {
  SupplierImportError,
  fetchSupplierLogos,
  importCatalogue,
  previewCatalogue,
  readCatalogue,
  type CataloguePreview,
  type CatalogueImportResult,
} from "@/lib/services/purchasing/supplier-import";
import { DomainError } from "@/lib/errors";
import { PriceListError } from "@/lib/imports/price-list";
import { todayParis } from "@/lib/web/scope";
import { PurchaseError } from "@/lib/services/purchasing/purchases-commun";
import {
  setSupplierDeliveryDay,
  setSupplierPlanningTerms,
  setSuppliersFamily,
} from "@/lib/services/purchasing/purchases-fournisseurs";
import { AddressDirectoryError, searchAddresses, type AddressKind } from "@/lib/structure/address-directory";
import type { AddressLookupState } from "../equipe/actions";
import {
  SupplierDeletionError,
  deleteSuppliers,
  previewSupplierDeletion,
  type SupplierDeletionPreview,
} from "@/lib/services/purchasing/supplier-deletion";
import { ZodError } from "zod";
import {
  DirectoryError,
  SupplierLogoError,
  saveSupplierLogo,
  suggestSuppliers,
  type SupplierSuggestion,
} from "@/lib/services/purchasing/supplier-directory";
import {
  SupplierPackageError,
  importSupplierPackage,
  previewSupplierPackage,
  type PackageImportResult,
  type PackagePreview,
} from "@/lib/services/purchasing/supplier-package";
import { readSupplierPackage } from "@/lib/purchasing/supplier-package";
import { listEstablishments } from "@/lib/services/account/structure";
import { octetsRecus } from "@/lib/services/core/fichiers-recus";
import { asBoolean, asForm, asNumber, asOptionalText, asText, asTexts } from "@/lib/web/action-args";

export type LookupState = { ok: true; results: SupplierSuggestion[] } | { ok: false; error: string };

/** Suggestions de fiche (annuaire public) pendant la saisie du nom ou du SIRET d'un fournisseur. */
export async function lookupSupplierAction(q: string): Promise<LookupState> {
  q = asText(q);
  const s = await requirePage("purchases.manage");
  try {
    return { ok: true, results: await suggestSuppliers(s.ctx, String(q ?? "")) };
  } catch (e) {
    if (e instanceof DirectoryError || e instanceof PermissionDeniedError) return { ok: false, error: e.message };
    console.error("[fournisseurs] annuaire", e);
    return { ok: false, error: "Recherche impossible pour le moment : remplissez la fiche à la main." };
  }
}

/** Suggestions d'adresses (IGN / Base Adresse Nationale) pendant la saisie de la fiche fournisseur. Seul le texte tapé est envoyé. */
export async function lookupSupplierAddressAction(
  q: string,
  kind: AddressKind = "address",
): Promise<AddressLookupState> {
  q = asText(q);
  await requirePage("purchases.manage");
  try {
    return {
      ok: true,
      results: await searchAddresses(String(q ?? ""), kind === "municipality" ? "municipality" : "address"),
    };
  } catch (e) {
    if (e instanceof AddressDirectoryError) return { ok: false, error: e.message };
    console.error("[fournisseurs] adresses", e);
    return { ok: false, error: "Suggestions indisponibles pour le moment : saisissez à la main." };
  }
}

export type LogoState = { status: "idle" | "success" | "error"; message: string | null };

export async function supplierLogoAction(_p: LogoState, f: FormData): Promise<LogoState> {
  f = asForm(f);
  const s = await requirePage("purchases.manage");
  const id = String(f.get("id") ?? "");
  const file = f.get("logo");
  const remove = f.get("remove") === "1";
  try {
    if (remove) await saveSupplierLogo(s.ctx, id, null);
    else {
      if (!(file instanceof File) || !file.size)
        return { status: "error", message: "Choisissez une image (PNG, JPEG ou WebP)." };
      await saveSupplierLogo(s.ctx, id, await octetsRecus(file));
    }
  } catch (e) {
    if (e instanceof SupplierLogoError || e instanceof PermissionDeniedError)
      return { status: "error", message: e.message };
    console.error("[fournisseurs] logo", e);
    return { status: "error", message: "Erreur technique : logo non enregistré. Réessayez dans un instant." };
  }
  revalidatePath("/fournisseurs", "layout");
  revalidatePath("/achats", "layout");
  return { status: "success", message: remove ? "Logo retiré." : "Logo enregistré." };
}

/* ───────────── Import des fournisseurs et articles (v0.216) ───────────── */

export type CatalogueState =
  | { status: "idle" }
  | { status: "error"; message: string }
  | { status: "preview"; preview: CataloguePreview; fileNames: string[] }
  | { status: "done"; result: CatalogueImportResult; logos: { candidates: number; found: number } };

async function filesOf(f: FormData) {
  const list = f
    .getAll("files")
    .filter((x): x is File => x instanceof File && x.size > 0)
    .slice(0, 5);
  return Promise.all(list.map(async (x) => ({ name: x.name, bytes: await octetsRecus(x) })));
}
const importError = (e: unknown): CatalogueState => {
  if (e instanceof SupplierImportError || e instanceof PriceListError || e instanceof PermissionDeniedError)
    return { status: "error", message: e.message };
  console.error("[fournisseurs] import", e);
  return { status: "error", message: "Erreur technique : fichier non importé. Réessayez dans un instant." };
};

/** Lit les fichiers déposés et montre ce qui sera créé ; rien n'est enregistré. */
export async function previewCatalogueAction(f: FormData): Promise<CatalogueState> {
  f = asForm(f);
  const s = await requirePage("purchases.manage");
  try {
    const files = await filesOf(f);
    return {
      status: "preview",
      preview: await previewCatalogue(s.ctx, readCatalogue(files)),
      fileNames: files.map((x) => x.name),
    };
  } catch (e) {
    return importError(e);
  }
}

/** Crée les fournisseurs cochés, leurs produits et leurs prix, puis cherche leurs logos. */
export async function importCatalogueAction(f: FormData): Promise<CatalogueState> {
  f = asForm(f);
  const s = await requirePage("purchases.manage");
  try {
    const files = await filesOf(f);
    const only = f.getAll("only").map(String);
    const result = await importCatalogue(s.ctx, readCatalogue(files), {
      effectiveDate: todayParis(),
      fileName: files.map((x) => x.name).join(" + "),
      only,
      replace: f.get("replace") === "1",
    });
    const logos = await fetchSupplierLogos(s.ctx, result.supplierIds).catch((e) => {
      console.error("[fournisseurs] logos", e);
      return { candidates: 0, tried: 0, found: 0 };
    });
    revalidatePath("/fournisseurs", "layout");
    revalidatePath("/achats", "layout");
    revalidatePath("/stocks", "layout");
    return { status: "done", result, logos };
  } catch (e) {
    const state = importError(e);
    // Chaque fournisseur est enregistré l'un après l'autre : une panne au milieu laisse les premiers en place (C03-331).
    return state.status === "error" && !(e instanceof DomainError || e instanceof PermissionDeniedError)
      ? {
          status: "error",
          message:
            "Import interrompu : une partie des fournisseurs est peut-être déjà enregistrée. Relancez le même fichier, rien ne sera créé en double.",
        }
      : state;
  }
}

export type PackageState =
  | { status: "idle" }
  | { status: "error"; message: string }
  | { status: "preview"; preview: PackagePreview; fileName: string }
  | { status: "done"; result: PackageImportResult };

async function packageOf(f: FormData) {
  const file = f.get("file");
  if (!(file instanceof File) || !file.size)
    throw new SupplierPackageError("Déposez le fichier .zip exporté depuis l'autre établissement.");
  return { name: file.name, pkg: readSupplierPackage(await octetsRecus(file)) };
}
const packageError = (e: unknown): PackageState => {
  if (e instanceof SupplierPackageError || e instanceof PermissionDeniedError)
    return { status: "error", message: e.message };
  console.error("[fournisseurs] import paquet", e);
  return { status: "error", message: "Erreur technique : fichier non importé. Réessayez dans un instant." };
};

/** « Depuis un autre établissement ALTAIR » (v0.517) : lit le paquet et montre ce qui sera repris ; rien n'est enregistré. */
export async function previewPackageAction(f: FormData): Promise<PackageState> {
  f = asForm(f);
  const s = await requirePage("purchases.manage");
  try {
    const { name, pkg } = await packageOf(f);
    const ests = (await listEstablishments(s.ctx)).map((r) => ({ id: r.e.id, name: r.e.name }));
    return { status: "preview", preview: await previewSupplierPackage(s.ctx, pkg, ests), fileName: name };
  } catch (e) {
    return packageError(e);
  }
}

/** Importe les fournisseurs cochés (fiche, planning, logo), la mercuriale si demandé et les numéros client saisis. */
export async function importPackageAction(f: FormData): Promise<PackageState> {
  f = asForm(f);
  const s = await requirePage("purchases.manage");
  try {
    const { name, pkg } = await packageOf(f);
    const only = f.getAll("only").map(String);
    const customerRefs: Record<string, string> = {};
    for (const [k, v] of f.entries()) if (k.startsWith("ref-") && typeof v === "string") customerRefs[k.slice(4)] = v;
    const est = String(f.get("establishmentId") ?? "") || null;
    const result = await importSupplierPackage(s.ctx, pkg, {
      only,
      withMercuriale: f.get("mercuriale") === "1",
      establishmentId: est,
      customerRefs,
      fileName: name,
    });
    revalidatePath("/fournisseurs", "layout");
    revalidatePath("/achats", "layout");
    revalidatePath("/stocks", "layout");
    return { status: "done", result };
  } catch (e) {
    return packageError(e);
  }
}

/** Numéros client du restaurant chez ce fournisseur, un par établissement (v0.336 : le restaurant les gère lui-même). */
export async function saveCustomerRefsAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("purchases.manage");
  const supplierId = String(f.get("supplierId") ?? "");
  // Un collègue peut remplir un numéro au même moment : une case non touchée n'est pas renvoyée (tour 66).
  const inchanges = champsInchanges(f);
  const refs = f
    .getAll("establishmentId")
    .map(String)
    .filter((id) => !inchanges.has(`ref-${id}`))
    .map((establishmentId) => ({ establishmentId, customerRef: String(f.get(`ref-${establishmentId}`) ?? "") }));
  try {
    const r = await setSupplierCustomerRefs(s.ctx, supplierId, refs, { ip: (await requestMeta()).ip });
    revalidatePath(`/fournisseurs/${supplierId}`);
    return {
      status: "success",
      message: r.changed
        ? `${r.changed} numéro${r.changed > 1 ? "s" : ""} client enregistré${r.changed > 1 ? "s" : ""}.`
        : "Aucun changement.",
    };
  } catch (e) {
    if (e instanceof CustomerRefError || e instanceof PermissionDeniedError)
      return { status: "error", message: e.message };
    console.error("[numeros-client]", e);
    return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
  }
}

export type DeliveryDayState = { ok: true; days: number[] } | { ok: false; error: string };

/** Planning à cocher (v0.351) : un jour de livraison coché ou décoché, enregistré tout de suite. */
export async function toggleDeliveryDayAction(supplierId: string, day: number, on: boolean): Promise<DeliveryDayState> {
  on = asBoolean(on);
  day = asNumber(day);
  supplierId = asText(supplierId);
  const s = await requirePage("purchases.manage");
  try {
    const days = await setSupplierDeliveryDay(s.ctx, String(supplierId), Number(day), on === true);
    revalidatePath("/fournisseurs");
    revalidatePath(`/fournisseurs/${supplierId}`);
    revalidatePath("/achats", "layout");
    return { ok: true, days };
  } catch (e) {
    if (e instanceof PurchaseError || e instanceof PermissionDeniedError) return { ok: false, error: e.message };
    console.error("[fournisseurs] planning", e);
    return { ok: false, error: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
  }
}

export type SupplierDeletionState = { ok: true; preview: SupplierDeletionPreview } | { ok: false; error: string };
export type SupplierDeletedState = { ok: true; deleted: number; keptAsName: number } | { ok: false; error: string };

const deletionError = (e: unknown, what: string) => {
  if (e instanceof SupplierDeletionError || e instanceof PermissionDeniedError) return e.message;
  if (e instanceof ZodError) return e.issues[0]?.message ?? "Sélection invalide.";
  console.error(`[fournisseurs] ${what}`, e);
  return "Erreur technique : rien n'a été supprimé. Réessayez dans un instant.";
};

/** Fenêtre de confirmation (v0.354) : ce qui sera supprimé pour les fournisseurs cochés ; rien n'est changé. */
export async function previewSupplierDeletionAction(ids: string[]): Promise<SupplierDeletionState> {
  ids = asTexts(ids);
  const s = await requirePage("purchases.manage");
  try {
    return { ok: true, preview: await previewSupplierDeletion(s.ctx, (ids ?? []).map(String)) };
  } catch (e) {
    return { ok: false, error: deletionError(e, "aperçu suppression") };
  }
}

/** Supprime définitivement les fournisseurs cochés et leurs données ; l'historique passé garde leur nom. */
export async function deleteSuppliersAction(ids: string[], expectedPrices: number): Promise<SupplierDeletedState> {
  expectedPrices = asNumber(expectedPrices);
  ids = asTexts(ids);
  const s = await requirePage("purchases.manage");
  try {
    const r = await deleteSuppliers(s.ctx, (ids ?? []).map(String), {
      confirm: true,
      expectedPrices: Number(expectedPrices),
      ip: (await requestMeta()).ip,
    });
    revalidatePath("/fournisseurs", "layout");
    revalidatePath("/achats", "layout");
    revalidatePath("/stocks", "layout");
    return { ok: true, deleted: r.deleted, keptAsName: r.keptAsName };
  } catch (e) {
    return { ok: false, error: deletionError(e, "suppression") };
  }
}

export type FamilyChangeState = { ok: true; updated: number; family: string | null } | { ok: false; error: string };

/** « Changer de famille » sur les fournisseurs cochés (v0.362). Famille vide = retirer la famille. */
export async function setSuppliersFamilyAction(ids: string[], family: string): Promise<FamilyChangeState> {
  family = asText(family);
  ids = asTexts(ids);
  const s = await requirePage("purchases.manage");
  try {
    const r = await setSuppliersFamily(s.ctx, (ids ?? []).map(String), String(family ?? ""));
    revalidatePath("/fournisseurs", "layout");
    return { ok: true, ...r };
  } catch (e) {
    if (e instanceof PurchaseError || e instanceof PermissionDeniedError) return { ok: false, error: e.message };
    console.error("[fournisseurs] famille", e);
    return { ok: false, error: "Changement de famille impossible pour le moment." };
  }
}

export type PlanningTermsState =
  | {
      ok: true;
      minOrderHt: string | null;
      minOrderQuantity: string | null;
      minOrderUnit: string | null;
      leadTimeDays: number | null;
      orderCutoff: string | null;
      orderNote: string | null;
    }
  | { ok: false; error: string };

/** Planning (v0.369) : franco, délai J+n ou heure limite modifiés dans le tableau, enregistrés tout de suite. */
export async function savePlanningTermsAction(
  supplierId: string,
  field: "minOrderHt" | "leadTimeDays" | "orderCutoff" | "orderNote",
  value: string,
  minOrderUnit?: string,
): Promise<PlanningTermsState> {
  minOrderUnit = asOptionalText(minOrderUnit);
  value = asText(value);
  supplierId = asText(supplierId);
  const s = await requirePage("purchases.manage");
  if (!["minOrderHt", "leadTimeDays", "orderCutoff", "orderNote"].includes(field))
    return { ok: false, error: "Case non reconnue : rechargez la page, puis recommencez." };
  try {
    const input: Record<string, string | null> = { [field]: String(value ?? "").trim() || null };
    // Franco (v0.429) : l'unité choisie (€ HT, bouteilles, litres) part avec le montant.
    if (field === "minOrderHt" && minOrderUnit) input.minOrderUnit = String(minOrderUnit);
    const row = await setSupplierPlanningTerms(s.ctx, String(supplierId), input as never);
    revalidatePath("/fournisseurs");
    revalidatePath(`/fournisseurs/${supplierId}`);
    revalidatePath("/achats", "layout");
    return { ok: true, ...row };
  } catch (e) {
    if (e instanceof PurchaseError || e instanceof PermissionDeniedError) return { ok: false, error: e.message };
    console.error("[fournisseurs] planning conditions", e);
    return { ok: false, error: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
  }
}
