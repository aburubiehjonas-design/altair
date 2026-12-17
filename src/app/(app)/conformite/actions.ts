"use server";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import {
  ComplianceError,
  saveRegulatoryProfile,
  setComplianceItem,
  profileSchema,
} from "@/lib/services/compliance/compliance";
import { createInspectionShare, revokeInspectionShare } from "@/lib/services/compliance/compliance-share";
import type { FormState } from "@/components/ui/action-form";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): FormState {
  if (e instanceof ZodError)
    return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof ComplianceError || e instanceof PermissionDeniedError)
    return { status: "error", message: e.message };
  console.error("[conformite]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
}
const refresh = () => revalidatePath("/conformite", "layout");

/** Vérifié (avec justificatif), non applicable (avec motif), en cours (avec note) ou retour à « non vérifiable ». Le bouton choisi porte l'état. */
export async function setItemAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("compliance.manage");
  const status = str(f, "status");
  try {
    await setComplianceItem(s.ctx, {
      establishmentId: str(f, "establishmentId"),
      obligationCode: str(f, "code"),
      status,
      documentId: str(f, "documentId") || null,
      note: str(f, "note"),
      reason: str(f, "reason"),
    });
  } catch (e) {
    return fail(e);
  }
  refresh();
  return {
    status: "success",
    message:
      status === "verifie"
        ? "Marqué vérifié avec son justificatif."
        : status === "non_applicable_declare"
          ? "Déclaré non applicable par l'établissement."
          : status === "en_cours"
            ? "Marqué en cours de traitement."
            : "Revenu à « non vérifiable ».",
  };
}

export async function saveProfileAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("compliance.manage");
  const input = Object.fromEntries(Object.keys(profileSchema.shape).map((k) => [k, str(f, k)]));
  try {
    await saveRegulatoryProfile(s.ctx, str(f, "establishmentId"), input);
  } catch (e) {
    return fail(e);
  }
  refresh();
  return { status: "success", message: "Profil réglementaire enregistré." };
}

async function origin() {
  const h = await headers();
  return `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host")}`;
}

/** Lien temporaire pour le contrôleur : le jeton n'est montré qu'une fois, dans le fragment de l'adresse. */
export async function createShareAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("compliance.manage");
  try {
    const r = await createInspectionShare(s.ctx, {
      establishmentId: str(f, "establishmentId"),
      inspector: str(f, "inspector"),
      hours: Number(str(f, "hours")),
      label: str(f, "label"),
      authorName: s.user.displayName || s.user.email,
    });
    refresh();
    return {
      status: "success",
      message: "Lien créé. Il ne sera plus affiché : copiez-le maintenant.",
      link: `${await origin()}/controle#jeton=${r.token}`,
      linkLabel: `Lien en lecture seule à transmettre au contrôleur (valable jusqu'au ${r.expiresAt.toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" })}) :`,
    };
  } catch (e) {
    return fail(e);
  }
}

export async function revokeShareAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("compliance.manage");
  try {
    await revokeInspectionShare(s.ctx, str(f, "establishmentId"), str(f, "id"));
  } catch (e) {
    return fail(e);
  }
  refresh();
  return { status: "success", message: "Lien révoqué : il ne fonctionne plus." };
}
