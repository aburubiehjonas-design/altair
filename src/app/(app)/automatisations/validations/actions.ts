"use server";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { AutomationError, decideApproval } from "@/lib/services/steering/automations";
import { todayParis } from "@/lib/web/scope";
import type { FormState } from "@/components/ui/action-form";
import { pluriel } from "@/lib/format/pluriel";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");

export async function decideApprovalAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage();
  const decision = str(f, "decision") === "reject" ? "reject" : "approve";
  try {
    const r = await decideApproval(s.ctx, str(f, "id"), decision, str(f, "reason") || null, todayParis());
    revalidatePath("/automatisations/validations");
    return {
      status: "success",
      message:
        decision === "reject"
          ? "Refusée : personne n'est prévenu."
          : r.delivered
            ? `Validée : ${pluriel(r.delivered, "personne prévenue")}.`
            : "Validée, mais la situation n'existe plus (ou n'est visible par aucun destinataire) : personne n'a été prévenu.",
    };
  } catch (e) {
    if (e instanceof AutomationError) return { status: "error", message: e.message };
    console.error("[automatisations] validation", e);
    return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
  }
}
