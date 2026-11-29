"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { EstablishmentDeletionError, deleteEstablishment } from "@/lib/services/establishment-deletion";

export type DeleteState = { status: "idle" | "error"; message: string | null };

export async function deleteEstablishmentAction(_p: DeleteState, f: FormData): Promise<DeleteState> {
  const s = await requirePage("structure.manage");
  try {
    await deleteEstablishment(s.ctx, { establishmentId: String(f.get("establishmentId") ?? ""), confirmName: String(f.get("confirmName") ?? "") });
  } catch (e) {
    if (e instanceof EstablishmentDeletionError) return { status: "error", message: e.message };
    if (e instanceof PermissionDeniedError) return { status: "error", message: "Seul le propriétaire du compte peut supprimer un établissement." };
    console.error("[établissement] suppression", e);
    return { status: "error", message: "Erreur technique : rien n'a été effacé." };
  }
  revalidatePath("/", "layout");
  redirect("/administration?supprime=1");
}
