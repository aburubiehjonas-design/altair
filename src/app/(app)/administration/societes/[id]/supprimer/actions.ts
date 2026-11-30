"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { CompanyDeletionError, deleteCompany } from "@/lib/services/company-deletion";
import { EstablishmentDeletionError } from "@/lib/services/establishment-deletion";

export type DeleteCompanyState = { status: "idle" | "error"; message: string | null };

export async function deleteCompanyAction(_p: DeleteCompanyState, f: FormData): Promise<DeleteCompanyState> {
  const s = await requirePage("structure.manage");
  try {
    await deleteCompany(s.ctx, { companyId: String(f.get("companyId") ?? ""), confirmName: String(f.get("confirmName") ?? "") });
  } catch (e) {
    if (e instanceof CompanyDeletionError || e instanceof EstablishmentDeletionError) return { status: "error", message: e.message };
    if (e instanceof PermissionDeniedError) return { status: "error", message: "Seul le propriétaire du compte (avec accès à tous les établissements) peut supprimer une société." };
    console.error("[société] suppression", e);
    return { status: "error", message: "Erreur technique : rien n'a été effacé." };
  }
  revalidatePath("/", "layout");
  redirect("/administration?supprime=societe");
}
