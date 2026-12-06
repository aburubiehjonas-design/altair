"use server";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import type { FormState } from "@/components/ui/action-form";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { SupplierImportError, fetchSupplierLogos, importCatalogue, previewCatalogue, readCatalogue, type CataloguePreview, type CatalogueImportResult } from "@/lib/services/supplier-import";
import { PriceListError } from "@/lib/imports/price-list";
import { todayParis } from "@/lib/web/scope";
import { DirectoryError, SupplierLogoError, saveSupplierLogo, suggestSuppliers, type SupplierSuggestion } from "@/lib/services/supplier-directory";

export type LookupState = { ok: true; results: SupplierSuggestion[] } | { ok: false; error: string };

/** Suggestions de fiche (annuaire public) pendant la saisie du nom ou du SIRET d'un fournisseur. */
export async function lookupSupplierAction(q: string): Promise<LookupState> {
  const s = await requirePage("purchases.manage");
  try { return { ok: true, results: await suggestSuppliers(s.ctx, String(q ?? "")) }; }
  catch (e) {
    if (e instanceof DirectoryError || e instanceof PermissionDeniedError) return { ok: false, error: e.message };
    console.error("[fournisseurs] annuaire", e);
    return { ok: false, error: "Recherche impossible pour le moment : remplissez la fiche à la main." };
  }
}

export type LogoState = { status: "idle" | "success" | "error"; message: string | null };

export async function supplierLogoAction(_p: LogoState, f: FormData): Promise<LogoState> {
  const s = await requirePage("purchases.manage");
  const id = String(f.get("id") ?? "");
  const file = f.get("logo");
  const remove = f.get("remove") === "1";
  try {
    if (remove) await saveSupplierLogo(s.ctx, id, null);
    else {
      if (!(file instanceof File) || !file.size) return { status: "error", message: "Choisissez une image (PNG, JPEG ou WebP)." };
      await saveSupplierLogo(s.ctx, id, new Uint8Array(await file.arrayBuffer()));
    }
  } catch (e) {
    if (e instanceof SupplierLogoError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
    console.error("[fournisseurs] logo", e);
    return { status: "error", message: "Erreur technique : logo non enregistré." };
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
  const list = f.getAll("files").filter((x): x is File => x instanceof File && x.size > 0).slice(0, 5);
  return Promise.all(list.map(async (x) => ({ name: x.name, bytes: new Uint8Array(await x.arrayBuffer()) })));
}
const importError = (e: unknown): CatalogueState => {
  if (e instanceof SupplierImportError || e instanceof PriceListError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[fournisseurs] import", e);
  return { status: "error", message: "Erreur technique : fichier non importé." };
};

/** Lit les fichiers déposés et montre ce qui sera créé ; rien n'est enregistré. */
export async function previewCatalogueAction(f: FormData): Promise<CatalogueState> {
  const s = await requirePage("purchases.manage");
  try {
    const files = await filesOf(f);
    return { status: "preview", preview: await previewCatalogue(s.ctx, readCatalogue(files)), fileNames: files.map((x) => x.name) };
  } catch (e) { return importError(e); }
}

/** Crée les fournisseurs cochés, leurs produits et leurs prix, puis cherche leurs logos. */
export async function importCatalogueAction(f: FormData): Promise<CatalogueState> {
  const s = await requirePage("purchases.manage");
  try {
    const files = await filesOf(f);
    const only = f.getAll("only").map(String);
    const result = await importCatalogue(s.ctx, readCatalogue(files), { effectiveDate: todayParis(), fileName: files.map((x) => x.name).join(" + "), only, replace: f.get("replace") === "1" });
    const logos = await fetchSupplierLogos(s.ctx, result.supplierIds).catch((e) => { console.error("[fournisseurs] logos", e); return { candidates: 0, tried: 0, found: 0 }; });
    revalidatePath("/fournisseurs", "layout");
    revalidatePath("/achats", "layout");
    revalidatePath("/stocks", "layout");
    return { status: "done", result, logos };
  } catch (e) { return importError(e); }
}

/** Relance la recherche des logos manquants (tous les fournisseurs) et dit ce qui a été trouvé (v0.229). */
export async function fetchLogosAction(_p: FormState): Promise<FormState> {
  const s = await requirePage("purchases.manage");
  try {
    const r = await fetchSupplierLogos(s.ctx, null);
    revalidatePath("/fournisseurs", "layout");
    revalidatePath("/achats", "layout");
    if (!r.missing) return { status: "success", message: "Tous vos fournisseurs ont déjà un logo." };
    const parts = [`${r.found} logo${r.found > 1 ? "s" : ""} trouvé${r.found > 1 ? "s" : ""} sur ${r.tried} site${r.tried > 1 ? "s" : ""} consulté${r.tried > 1 ? "s" : ""}.`];
    if (r.withoutSite) parts.push(`${r.withoutSite} fournisseur${r.withoutSite > 1 ? "s" : ""} sans adresse e-mail à leur nom (Gmail, Orange… ou vide) : pas de site où chercher, déposez le logo sur la fiche.`);
    if (r.left) parts.push(`${r.left} restant${r.left > 1 ? "s" : ""} : cliquez de nouveau pour continuer.`);
    else if (r.tried > r.found) parts.push("Les autres sites ne publient pas d'image utilisable (PNG, JPEG ou WebP) : déposez le logo sur la fiche.");
    return { status: r.found ? "success" : "error", message: parts.join(" ") };
  } catch (e) {
    console.error("[fournisseurs] logos", e);
    return { status: "error", message: "La recherche des logos n'a pas abouti (sites injoignables depuis le serveur). Réessayez plus tard ou déposez le logo sur la fiche." };
  }
}
