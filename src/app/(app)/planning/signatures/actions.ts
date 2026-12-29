"use server";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import type { FormState } from "@/components/ui/action-form";
import { pluriel } from "@/lib/format/pluriel";
import { PlanningSignatureError } from "@/lib/services/team/planning-signatures-commun";
import { sendForSignature } from "@/lib/services/team/planning-signatures";
import { setSignatureAuto } from "@/lib/services/team/planning-signatures-auto";
import { missedNames } from "@/lib/services/team/planning-notices";
import { todayParis } from "@/lib/web/scope";
import { asForm } from "@/lib/web/action-args";

/** Envoie (ou renvoie) une semaine ou un mois à signer aux salariés cochés (v0.272). */
export async function sendForSignatureAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  try {
    const r = await sendForSignature(
      s.ctx,
      String(f.get("establishmentId") ?? ""),
      String(f.get("periode") ?? ""),
      String(f.get("debut") ?? ""),
      f.getAll("employee").map(String),
    );
    revalidatePath("/planning");
    revalidatePath("/planning/signatures");
    return {
      status: "success",
      message: `Planning envoyé à signer à ${pluriel(r.sent, "salarié")}, dans Mon planning : ${r.label}.${r.silent.length ? ` Ni e-mail ni téléphone pour ${missedNames(r.silent)} : prévenez-${r.silent.length > 1 ? "les" : "le"} vous-même.` : ""}`,
    };
  } catch (e) {
    if (e instanceof PlanningSignatureError || e instanceof PermissionDeniedError)
      return { status: "error", message: e.message };
    console.error("[planning, envoi signature]", e);
    return { status: "error", message: "Erreur technique : rien n'a été envoyé. Réessayez dans un instant." };
  }
}

/** Envoi automatique chaque semaine, chaque mois, ou à la main (v0.322). */
export async function setSignatureAutoAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  try {
    const mode = await setSignatureAuto(
      s.ctx,
      String(f.get("establishmentId") ?? ""),
      String(f.get("mode") ?? ""),
      todayParis(),
    );
    revalidatePath("/planning/signatures");
    return {
      status: "success",
      message:
        mode === "semaine"
          ? "Envoi automatique chaque lundi matin (semaine passée)."
          : mode === "mois"
            ? "Envoi automatique le 1er de chaque mois (mois passé)."
            : "Envoi automatique arrêté.",
    };
  } catch (e) {
    if (e instanceof PlanningSignatureError || e instanceof PermissionDeniedError)
      return { status: "error", message: e.message };
    console.error("[planning, envoi automatique]", e);
    return { status: "error", message: "Erreur technique : réglage non enregistré. Réessayez dans un instant." };
  }
}
