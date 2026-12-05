"use server";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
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
