"use server";
import { DomainError } from "@/lib/errors";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { confirmOwnPassword } from "@/lib/services/account/account";
import { DELETE_RIGHT_MESSAGE } from "@/lib/services/account/structure-deletion-rights";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { deleteCompany } from "@/lib/services/account/company-deletion";
import { asForm } from "@/lib/web/action-args";

export type DeleteCompanyState = { status: "idle" | "error"; message: string | null };

export async function deleteCompanyAction(_p: DeleteCompanyState, f: FormData): Promise<DeleteCompanyState> {
  f = asForm(f);
  const s = await requirePage(undefined, { arret: true }); // droits vérifiés par le service (propriétaire, ou super-administrateur dans une organisation de test)
  try {
    await confirmOwnPassword(s.user.id, String(f.get("password") ?? "").slice(0, 256));
    await deleteCompany(s.ctx, {
      companyId: String(f.get("companyId") ?? ""),
      confirmName: String(f.get("confirmName") ?? ""),
    });
  } catch (e) {
    if (e instanceof PermissionDeniedError) return { status: "error", message: DELETE_RIGHT_MESSAGE };
    if (e instanceof DomainError) return { status: "error", message: e.message };
    console.error("[société] suppression", e);
    return { status: "error", message: "Erreur technique : rien n'a été effacé. Réessayez dans un instant." };
  }
  revalidatePath("/", "layout");
  redirect("/administration?supprime=societe");
}
