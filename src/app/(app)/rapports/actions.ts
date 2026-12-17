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
  console.error("[rapports]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
}

export async function addScheduleAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("reports.manage");
  try {
    await addSchedule(s.ctx, {
      kind: (str(f, "kind") || "gestion") as "gestion",
      name: str(f, "name"),
      establishmentId: str(f, "establishmentId"),
      frequency: str(f, "frequency") as "weekly",
      sendTime: str(f, "sendTime") || "07:00",
      weekdays: f.getAll("weekdays").map(String),
      attachPdf: f.get("attachPdf") === "on",
      notifyInApp: f.get("notifyInApp") === "on",
      recipients: str(f, "recipients"),
      indicators: str(f, "indicators"),
      audience: str(f, "audience"),
      conditionIndicator: str(f, "conditionIndicator"),
      conditionOp: str(f, "conditionOp"),
      conditionValue: str(f, "conditionValue"),
    });
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/rapports");
  return { status: "success", message: "Envoi automatique enregistré." };
}

export async function removeScheduleAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("reports.manage");
  try {
    await removeSchedule(s.ctx, str(f, "id"));
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/rapports");
  return { status: "success", message: "Envoi automatique supprimé." };
}
