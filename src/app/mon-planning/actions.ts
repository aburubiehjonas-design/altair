"use server";
import { revalidatePath } from "next/cache";
import { requestMeta, requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { SpaceError, uploadMyFile } from "@/lib/services/team/employee-space";
import type { FormState } from "@/components/ui/action-form";
import { ZodError } from "zod";
import { PayrollDeductionError, requestAdvance } from "@/lib/services/team/payroll-deductions";
import { PlanningSignatureError, saveMySignature, signMyPeriod } from "@/lib/services/team/planning-signatures";
import { SignatureError, signWithMySignature } from "@/lib/services/team/signatures";

/** Le salarié dépose un document sur sa fiche (arrêt maladie, pièce d'identité…). */
export async function uploadMyFileAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("self.view");
  const file = f.get("file");
  if (!(file instanceof File) || !file.size)
    return { status: "error", message: "Choisissez un fichier ou prenez une photo." };
  try {
    await uploadMyFile(s.ctx, {
      category: String(f.get("category") ?? ""),
      title: String(f.get("title") ?? ""),
      fileName: file.name,
      bytes: new Uint8Array(await file.arrayBuffer()),
    });
  } catch (e) {
    if (e instanceof SpaceError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
    console.error("[mon planning, dépôt]", e);
    return { status: "error", message: "Erreur technique : le document n'a pas été envoyé." };
  }
  revalidatePath("/mon-planning/documents");
  return { status: "success", message: "Document envoyé à votre responsable." };
}

/** Demande d'acompte sur salaire (v0.268), envoyée à la direction de l'établissement. */
export async function requestAdvanceAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("self.view");
  try {
    await requestAdvance(s.ctx, {
      month: String(f.get("month") ?? ""),
      amount: String(f.get("amount") ?? ""),
      note: String(f.get("note") ?? ""),
    });
  } catch (e) {
    if (e instanceof PayrollDeductionError || e instanceof PermissionDeniedError)
      return { status: "error", message: e.message };
    if (e instanceof ZodError) return { status: "error", message: e.issues[0]?.message ?? "Saisie invalide." };
    console.error("[mon planning, acompte]", e);
    return { status: "error", message: "Erreur technique : la demande n'a pas été envoyée." };
  }
  revalidatePath("/mon-planning/acompte");
  return { status: "success", message: "Demande envoyée à votre responsable." };
}

/**
 * Le salarié signe une période envoyée par son responsable (v0.272) : la première fois avec sa signature tracée,
 * ensuite d'un clic (signature gardée). Adresse IP et appareil sont gardés au journal de preuve.
 */
export async function signMyPeriodAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("self.view");
  try {
    await signMyPeriod(
      s.ctx,
      String(f.get("periode") ?? ""),
      String(f.get("debut") ?? ""),
      f.get("drawing") ? String(f.get("drawing")) : null,
      await requestMeta(),
    );
  } catch (e) {
    if (e instanceof PlanningSignatureError || e instanceof PermissionDeniedError)
      return { status: "error", message: e.message };
    console.error("[mon planning, signature]", e);
    return { status: "error", message: "Erreur technique : la signature n'a pas été enregistrée." };
  }
  revalidatePath("/mon-planning");
  revalidatePath("/mon-planning/signer");
  return { status: "success", message: "Horaires signés. Merci !" };
}

/** Mon planning › Ma signature (v0.286) : tracer ou refaire sa signature, régler son paraphe. */
export async function saveMySignatureAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("self.view");
  try {
    await saveMySignature(
      s.ctx,
      { drawing: f.get("drawing") ? String(f.get("drawing")) : null, initials: String(f.get("initials") ?? "") },
      await requestMeta(),
    );
  } catch (e) {
    if (e instanceof PlanningSignatureError || e instanceof PermissionDeniedError)
      return { status: "error", message: e.message };
    console.error("[mon planning, ma signature]", e);
    return { status: "error", message: "Erreur technique : la signature n'a pas été enregistrée." };
  }
  revalidatePath("/mon-planning", "layout");
  return { status: "success", message: "Signature et paraphe enregistrés." };
}

/** Signer un document de l'employeur avec sa signature enregistrée, depuis son compte (v0.286). */
export async function signWithMySignatureAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("self.view");
  try {
    await signWithMySignature(s.ctx, String(f.get("id") ?? ""), await requestMeta());
  } catch (e) {
    if (e instanceof SignatureError || e instanceof PermissionDeniedError)
      return { status: "error", message: e.message };
    console.error("[mon planning, signer un document]", e);
    return { status: "error", message: "Erreur technique : le document n'a pas été signé." };
  }
  revalidatePath("/mon-planning", "layout");
  return {
    status: "success",
    message: "Document signé. L'exemplaire signé est dans vos documents et vous a été envoyé par e-mail.",
  };
}
