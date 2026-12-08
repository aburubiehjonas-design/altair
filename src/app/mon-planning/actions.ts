"use server";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { SpaceError, uploadMyFile } from "@/lib/services/employee-space";
import type { FormState } from "@/components/ui/action-form";
import { ZodError } from "zod";
import { PayrollDeductionError, requestAdvance } from "@/lib/services/payroll-deductions";
import { PlanningSignatureError, signMyWeek } from "@/lib/services/planning-signatures";

/** Le salarié dépose un document sur sa fiche (arrêt maladie, pièce d'identité…). */
export async function uploadMyFileAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("self.view");
  const file = f.get("file");
  if (!(file instanceof File) || !file.size) return { status: "error", message: "Choisissez un fichier ou prenez une photo." };
  try {
    await uploadMyFile(s.ctx, { category: String(f.get("category") ?? ""), title: String(f.get("title") ?? ""), fileName: file.name, bytes: new Uint8Array(await file.arrayBuffer()) });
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
    await requestAdvance(s.ctx, { month: String(f.get("month") ?? ""), amount: String(f.get("amount") ?? ""), note: String(f.get("note") ?? "") });
  } catch (e) {
    if (e instanceof PayrollDeductionError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
    if (e instanceof ZodError) return { status: "error", message: e.issues[0]?.message ?? "Saisie invalide." };
    console.error("[mon planning, acompte]", e);
    return { status: "error", message: "Erreur technique : la demande n'a pas été envoyée." };
  }
  revalidatePath("/mon-planning/acompte");
  return { status: "success", message: "Demande envoyée à votre responsable." };
}

/** Le salarié signe son planning publié de la semaine (v0.268). */
export async function signMyWeekAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("self.view");
  try { await signMyWeek(s.ctx, String(f.get("date") ?? ""), String(f.get("drawing") ?? "")); } catch (e) {
    if (e instanceof PlanningSignatureError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
    console.error("[mon planning, signature]", e);
    return { status: "error", message: "Erreur technique : la signature n'a pas été enregistrée." };
  }
  revalidatePath("/mon-planning");
  return { status: "success", message: "Planning signé. Merci !" };
}
