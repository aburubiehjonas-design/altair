"use server";
import { deliverAfterResponse } from "@/lib/web/mail-after";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { SpaceError, cancelAbsenceRequest, requestAbsence, updateMyContact } from "@/lib/services/employee-space";
import type { FormState } from "@/components/ui/action-form";

async function run(fn: () => Promise<unknown>, ok: string, path: string): Promise<FormState> {
  try {
    await fn();
    revalidatePath(path);
    return { status: "success", message: ok };
  } catch (e) {
    if (e instanceof ZodError) return { status: "error", message: e.issues.map((i) => i.message).slice(0, 3).join(" · ") };
    if (e instanceof SpaceError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
    console.error("[espace salarié]", e);
    return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
  }
}
const str = (f: FormData, k: string) => String(f.get(k) ?? "");

export async function updateContactAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("self.view");
  return run(() => updateMyContact(s.ctx, Object.fromEntries(["phone", "addressLine", "postalCode", "city", "emergencyContact", "emergencyPhone"].map((k) => [k, str(f, k)]))), "Coordonnées enregistrées.", "/moi/profil");
}
export async function requestAbsenceAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("self.view");
  deliverAfterResponse(s.ctx.organizationId);
  return run(() => requestAbsence(s.ctx, { kind: str(f, "kind"), part: (str(f, "part") || "journee") as "journee", startDate: str(f, "startDate"), endDate: str(f, "endDate"), comment: str(f, "comment") }),
    "Demande envoyée à votre responsable.", "/moi/profil");
}
export async function cancelRequestAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("self.view");
  return run(() => cancelAbsenceRequest(s.ctx, str(f, "id")), "Demande annulée.", "/moi/profil");
}
