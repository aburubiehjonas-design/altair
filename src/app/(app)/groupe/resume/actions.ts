"use server";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { ReportError, addSchedule, removeSchedule } from "@/lib/services/steering/reports";
import type { FormState } from "@/components/ui/action-form";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): FormState {
  if (e instanceof ZodError)
    return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof ReportError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[groupe/resume]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
}

/** Programme l'envoi du résumé du groupe (propriétaire, direction, gérant). */
export async function addGroupSummaryAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("dashboard.view");
  const frequency = str(f, "frequency") as "weekly";
  try {
    await addSchedule(s.ctx, {
      kind: "groupe",
      name: str(f, "name"),
      frequency,
      sendTime: str(f, "sendTime") || "07:00",
      weekdays: frequency === "weekly" ? [str(f, "weekday") || "1"] : f.getAll("weekdays").map(String),
      attachPdf: false,
      notifyInApp: f.get("notifyInApp") === "on",
      // Membres cochés + adresses saisies (facultatives), dédoublonnés par le schéma.
      recipients: [...f.getAll("members").map(String), str(f, "recipients")].filter(Boolean).join(", "),
    });
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/groupe/resume");
  return { status: "success", message: "Envoi automatique du résumé enregistré." };
}

export async function removeGroupSummaryAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("dashboard.view");
  try {
    await removeSchedule(s.ctx, str(f, "id"));
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/groupe/resume");
  return { status: "success", message: "Envoi automatique supprimé." };
}
