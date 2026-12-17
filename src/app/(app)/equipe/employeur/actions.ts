"use server";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import {
  HrDocumentError,
  deleteEmployerSignature,
  deleteEmployerStamp,
  saveEmployerInitials,
  saveEmployerSignature,
  saveEmployerStamp,
  updateEmployer,
} from "@/lib/services/team/hr-documents";
import type { FormState } from "@/components/ui/action-form";

export type ActionState = {
  status: "idle" | "success" | "error";
  message: string | null;
  fieldErrors: Record<string, string>;
};
const FIELDS = [
  "representativeCivility",
  "rcsCity",
  "urssafNumber",
  "mobilityArea",
  "representativeName",
  "representativeTitle",
  "siret",
  "apeCode",
  "addressLine",
  "postalCode",
  "city",
  "urssaf",
  "pensionFund",
  "welfareFund",
  "healthInsurer",
  "occupationalHealth",
  "urssafCode",
  "occupationalHealthCode",
  "videoSurveillance",
] as const;

export async function updateEmployerAction(_p: ActionState, f: FormData): Promise<ActionState> {
  const s = await requirePage("team.manage");
  try {
    await updateEmployer(
      s.ctx,
      String(f.get("establishmentId") ?? ""),
      Object.fromEntries(FIELDS.map((k) => [k, String(f.get(k) ?? "")])),
      undefined,
      { keepEstablishment: f.get("keepEstablishment") === "1" },
    );
    revalidatePath("/equipe", "layout");
    revalidatePath("/administration", "layout");
    return { status: "success", message: "Mentions employeur enregistrées.", fieldErrors: {} };
  } catch (e) {
    if (e instanceof ZodError) {
      const fieldErrors: Record<string, string> = {};
      for (const i of e.issues) fieldErrors[i.path.join(".")] ??= i.message;
      return { status: "error", message: Object.values(fieldErrors).join(" · "), fieldErrors };
    }
    if (e instanceof HrDocumentError || e instanceof PermissionDeniedError)
      return { status: "error", message: e.message, fieldErrors: {} };
    console.error("[employeur]", e);
    return { status: "error", message: "Erreur technique : rien n'a été enregistré.", fieldErrors: {} };
  }
}

async function runSig(fn: () => Promise<void>, ok: string): Promise<FormState> {
  try {
    await fn();
  } catch (e) {
    if (e instanceof HrDocumentError || e instanceof PermissionDeniedError)
      return { status: "error", message: e.message };
    console.error("[employeur] signature", e);
    return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
  }
  revalidatePath("/equipe/employeur");
  revalidatePath("/administration", "layout");
  return { status: "success", message: ok };
}

export async function saveEmployerSignatureAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("team.manage");
  return runSig(
    () => saveEmployerSignature(s.ctx, String(f.get("establishmentId") ?? ""), String(f.get("drawing") ?? "")),
    "Signature enregistrée : elle sera apposée sur les prochains documents générés.",
  );
}

export async function deleteEmployerSignatureAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("team.manage");
  return runSig(() => deleteEmployerSignature(s.ctx, String(f.get("establishmentId") ?? "")), "Signature supprimée.");
}

/* v0.286 : paraphe et tampon de la société (Administration › établissement). */
export async function saveEmployerInitialsAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("team.manage");
  return runSig(
    () => saveEmployerInitials(s.ctx, String(f.get("establishmentId") ?? ""), String(f.get("initials") ?? "")),
    "Paraphe enregistré : il figurera en bas de chaque page des contrats et avenants.",
  );
}

export async function saveEmployerStampAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("team.manage");
  return runSig(
    () => saveEmployerStamp(s.ctx, String(f.get("establishmentId") ?? ""), String(f.get("stamp") ?? "")),
    "Tampon enregistré : il sera apposé à côté de la signature.",
  );
}

export async function deleteEmployerStampAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("team.manage");
  return runSig(() => deleteEmployerStamp(s.ctx, String(f.get("establishmentId") ?? "")), "Tampon retiré.");
}
