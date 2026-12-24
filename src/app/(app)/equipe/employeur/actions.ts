"use server";
import { champsInchanges } from "@/lib/web/saisie-fusion";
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
import {
  DpaeLoginError,
  acceptDpaeMandate,
  deleteDpaeLogin,
  revokeDpaeMandate,
  saveDpaeLogin,
  testDpaeLink,
} from "@/lib/services/team/dpae-login";
import type { FormState } from "@/components/ui/action-form";
import { asForm } from "@/lib/web/action-args";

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
  f = asForm(f);
  const s = await requirePage("team.manage");
  try {
    await updateEmployer(
      s.ctx,
      String(f.get("establishmentId") ?? ""),
      Object.fromEntries(FIELDS.map((k) => [k, String(f.get(k) ?? "")])),
      undefined,
      { keepEstablishment: f.get("keepEstablishment") === "1", untouched: champsInchanges(f) },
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
    return {
      status: "error",
      message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant.",
      fieldErrors: {},
    };
  }
}

async function runSig(fn: () => Promise<void>, ok: string): Promise<FormState> {
  try {
    await fn();
  } catch (e) {
    if (e instanceof HrDocumentError || e instanceof PermissionDeniedError)
      return { status: "error", message: e.message };
    console.error("[employeur] signature", e);
    return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
  }
  revalidatePath("/equipe/employeur");
  revalidatePath("/administration", "layout");
  return { status: "success", message: ok };
}

export async function saveEmployerSignatureAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  return runSig(
    () => saveEmployerSignature(s.ctx, String(f.get("establishmentId") ?? ""), String(f.get("drawing") ?? "")),
    "Signature enregistrée : elle sera apposée sur les prochains documents générés.",
  );
}

export async function deleteEmployerSignatureAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  return runSig(() => deleteEmployerSignature(s.ctx, String(f.get("establishmentId") ?? "")), "Signature supprimée.");
}

/* v0.286 : paraphe et tampon de la société (Administration › établissement). */
export async function saveEmployerInitialsAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  return runSig(
    () => saveEmployerInitials(s.ctx, String(f.get("establishmentId") ?? ""), String(f.get("initials") ?? "")),
    "Paraphe enregistré : il figurera en bas de chaque page des contrats et avenants.",
  );
}

export async function saveEmployerStampAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  return runSig(
    () => saveEmployerStamp(s.ctx, String(f.get("establishmentId") ?? ""), String(f.get("stamp") ?? "")),
    "Tampon enregistré : il sera apposé à côté de la signature.",
  );
}

export async function deleteEmployerStampAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  return runSig(() => deleteEmployerStamp(s.ctx, String(f.get("establishmentId") ?? "")), "Tampon retiré.");
}

/* v0.571 : identifiants de l'espace urssaf.fr de la société, pour « Envoyer la DPAE » (mot de passe chiffré, jamais réaffiché). */
export async function saveDpaeLoginAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  try {
    const v = await saveDpaeLogin(s.ctx, String(f.get("establishmentId") ?? ""), {
      siret: String(f.get("siret") ?? ""),
      nom: String(f.get("nom") ?? ""),
      prenom: String(f.get("prenom") ?? ""),
      password: String(f.get("password") ?? ""),
      mode: String(f.get("mode") ?? "essai"),
    });
    revalidatePath("/equipe", "layout");
    revalidatePath("/administration", "layout");
    return {
      status: "success",
      message:
        v.mode === "reel"
          ? "Espace urssaf.fr relié : les DPAE partent pour de vrai à l'URSSAF."
          : "Espace urssaf.fr relié en essai : l'URSSAF contrôle vos DPAE sans les enregistrer.",
    };
  } catch (e) {
    if (e instanceof ZodError) return { status: "error", message: e.issues.map((i) => i.message).join(" · ") };
    if (e instanceof DpaeLoginError || e instanceof PermissionDeniedError)
      return { status: "error", message: e.message };
    console.error("[employeur] urssaf", e instanceof Error ? e.message : "erreur");
    return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
  }
}

export async function deleteDpaeLoginAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  return runSig(
    () => deleteDpaeLogin(s.ctx, String(f.get("establishmentId") ?? "")),
    "Identifiants urssaf.fr effacés d'ALTAIR.",
  );
}

/* Concentrateur DPAE : le restaurant autorise ALTAIR à transmettre ses DPAE, sans mot de passe. */
export async function acceptDpaeMandateAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  let v;
  try {
    v = await acceptDpaeMandate(s.ctx, String(f.get("establishmentId") ?? ""), {
      nom: String(f.get("nom") ?? ""),
      prenom: String(f.get("prenom") ?? ""),
      mode: String(f.get("mode") ?? "essai"),
      accepted: f.get("accepted") === "1",
    });
  } catch (e) {
    return dpaeFail(e);
  }
  revalidatePath("/equipe", "layout");
  revalidatePath("/administration", "layout");
  return {
    status: "success",
    message:
      v.mode === "reel" && !v.serverTest
        ? "Autorisation enregistrée : les DPAE partent pour de vrai à l'URSSAF."
        : "Autorisation enregistrée, en essai : l'URSSAF contrôle vos DPAE sans les enregistrer.",
  };
}

export async function revokeDpaeMandateAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  try {
    await revokeDpaeMandate(s.ctx, String(f.get("establishmentId") ?? ""));
  } catch (e) {
    return dpaeFail(e);
  }
  revalidatePath("/equipe", "layout");
  revalidatePath("/administration", "layout");
  return { status: "success", message: "Autorisation retirée : ALTAIR n'envoie plus de DPAE pour cet établissement." };
}

export async function testDpaeLinkAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  try {
    const r = await testDpaeLink(s.ctx, String(f.get("establishmentId") ?? ""));
    return {
      status: "success",
      message: `L'URSSAF a reconnu ${r.via === "concentrateur" ? "le compte d'ALTAIR" : "votre espace urssaf.fr"}. Rien n'a été déclaré.`,
    };
  } catch (e) {
    return dpaeFail(e);
  }
}

function dpaeFail(e: unknown): FormState {
  if (e instanceof ZodError) return { status: "error", message: e.issues.map((i) => i.message).join(" · ") };
  if (e instanceof DpaeLoginError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[employeur] urssaf", e instanceof Error ? e.message : "erreur");
  return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
}
