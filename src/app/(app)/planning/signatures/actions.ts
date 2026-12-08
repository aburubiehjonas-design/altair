"use server";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import type { FormState } from "@/components/ui/action-form";
import { PlanningSignatureError, sendForSignature } from "@/lib/services/planning-signatures";

/** Envoie (ou renvoie) une semaine ou un mois à signer aux salariés cochés (v0.270). */
export async function sendForSignatureAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("team.manage");
  try {
    const r = await sendForSignature(s.ctx, String(f.get("establishmentId") ?? ""), String(f.get("periode") ?? ""), String(f.get("debut") ?? ""), f.getAll("employee").map(String));
    revalidatePath("/planning");
    revalidatePath("/planning/signatures");
    return { status: "success", message: `${r.label} envoyée à signer à ${r.sent} salarié${r.sent > 1 ? "s" : ""} (e-mail + Mon planning).` };
  } catch (e) {
    if (e instanceof PlanningSignatureError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
    console.error("[planning, envoi signature]", e);
    return { status: "error", message: "Erreur technique : rien n'a été envoyé." };
  }
}
