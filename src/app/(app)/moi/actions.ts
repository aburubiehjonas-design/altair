"use server";
import { deliverAfterResponse } from "@/lib/web/mail-after";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { SpaceError, cancelAbsenceRequest, requestAbsence, updateMyContact } from "@/lib/services/employee-space";
import { SwapError, answerSwap, cancelSwap, proposeSwap } from "@/lib/services/shift-swaps";
import { ClockError, punchPhone } from "@/lib/services/clock";
import { CLOCK_KIND_LABEL, type ClockKind } from "@/lib/team/clock";
import type { FormState } from "@/components/ui/action-form";

async function run(fn: () => Promise<unknown>, ok: string, path: string): Promise<FormState> {
  try {
    await fn();
    revalidatePath(path);
    return { status: "success", message: ok };
  } catch (e) {
    if (e instanceof ZodError) return { status: "error", message: e.issues.map((i) => i.message).slice(0, 3).join(" · ") };
    if (e instanceof SpaceError || e instanceof SwapError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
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

/* Échanges de shift */
export async function proposeSwapAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("self.view");
  // Valeur du choix : « idCollègue » (cession) ou « idCollègue:idShift » (échange).
  const [toEmployeeId = "", counterShiftId = ""] = str(f, "target").split(":");
  deliverAfterResponse(s.ctx.organizationId);
  return run(() => proposeSwap(s.ctx, { shiftId: str(f, "shiftId"), toEmployeeId, counterShiftId, message: str(f, "message") }), "Proposition envoyée à votre collègue.", "/moi/echanges");
}
export async function answerSwapAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("self.view");
  const accept = str(f, "decision") === "accept";
  deliverAfterResponse(s.ctx.organizationId);
  return run(() => answerSwap(s.ctx, str(f, "id"), accept), accept ? "Accepté : votre responsable doit maintenant valider l'échange." : "Proposition refusée.", "/moi/echanges");
}
export async function cancelSwapAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("self.view");
  return run(() => cancelSwap(s.ctx, str(f, "id")), "Demande annulée.", "/moi/echanges");
}

/* Pointage depuis le téléphone */
export type PhonePunchResult = { ok: true; message: string } | { ok: false; message: string };
export async function phonePunchAction(input: { establishmentId: string; kind: ClockKind; position: { lat: number; lng: number; accuracy: number } | null }): Promise<PhonePunchResult> {
  const s = await requirePage("self.view");
  try {
    const r = await punchPhone(s.ctx, input);
    revalidatePath("/moi/pointer");
    revalidatePath("/pointeuse", "layout");
    return { ok: true, message: `${r.firstName}, « ${CLOCK_KIND_LABEL[r.kind]} » enregistrée à ${r.time.replace(":", " h ")}.` };
  } catch (e) {
    if (e instanceof ZodError) return { ok: false, message: "Pointage invalide : rechargez la page." };
    if (e instanceof ClockError || e instanceof PermissionDeniedError) return { ok: false, message: e.message };
    console.error("[pointage téléphone]", e);
    return { ok: false, message: "Erreur technique : rien n'a été enregistré. Pointez sur la borne." };
  }
}
