"use server";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { ComplianceError, saveRegulatoryProfile, setComplianceItem, profileSchema } from "@/lib/services/compliance";
import type { FormState } from "@/components/ui/action-form";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): FormState {
  if (e instanceof ZodError) return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof ComplianceError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[conformite]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
}
const refresh = () => revalidatePath("/conformite", "layout");

/** Vérifié (avec justificatif), non applicable (avec motif), en cours (avec note) ou retour à « non vérifiable ». Le bouton choisi porte l'état. */
export async function setItemAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("compliance.manage");
  const status = str(f, "status");
  try {
    await setComplianceItem(s.ctx, { establishmentId: str(f, "establishmentId"), obligationCode: str(f, "code"), status, documentId: str(f, "documentId") || null, note: str(f, "note"), reason: str(f, "reason") });
  } catch (e) { return fail(e); }
  refresh();
  return { status: "success", message: status === "verifie" ? "Marqué vérifié avec son justificatif." : status === "non_applicable_declare" ? "Déclaré non applicable par l'établissement." : status === "en_cours" ? "Marqué en cours de traitement." : "Revenu à « non vérifiable »." };
}

export async function saveProfileAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("compliance.manage");
  const input = Object.fromEntries(Object.keys(profileSchema.shape).map((k) => [k, str(f, k)]));
  try { await saveRegulatoryProfile(s.ctx, str(f, "establishmentId"), input); } catch (e) { return fail(e); }
  refresh();
  return { status: "success", message: "Profil réglementaire enregistré." };
}
