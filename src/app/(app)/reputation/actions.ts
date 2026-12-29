"use server";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { ReviewError } from "@/lib/services/marketing/reputation-commun";
import { assignReview } from "@/lib/services/marketing/reputation-attribution";
import { deleteReview, saveNote, saveReply } from "@/lib/services/marketing/reputation-reponses";
import { saveSettings } from "@/lib/services/marketing/reputation-reglages";
import { ReputationPolicyError } from "@/lib/services/marketing/reputation-policy";
import { champsInchanges } from "@/lib/web/saisie-fusion";
import type { FormState } from "@/components/ui/action-form";
import { redirect } from "next/navigation";
import { asForm } from "@/lib/web/action-args";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): FormState {
  if (e instanceof ZodError)
    return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof ReviewError || e instanceof ReputationPolicyError || e instanceof PermissionDeniedError)
    return { status: "error", message: e.message };
  console.error("[réputation]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
}
const refresh = () => revalidatePath("/reputation", "layout");

export async function replyAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("reviews.manage");
  try {
    await saveReply(s.ctx, str(f, "id"), str(f, "reply"), undefined, undefined, str(f, "vue"));
  } catch (e) {
    return fail(e);
  }
  refresh();
  return {
    status: "success",
    message: str(f, "reply").trim() ? "Réponse enregistrée comme publiée." : "Réponse retirée.",
  };
}

export async function noteAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("reviews.manage");
  try {
    await saveNote(s.ctx, str(f, "id"), str(f, "note"), undefined, str(f, "vue"));
  } catch (e) {
    return fail(e);
  }
  refresh();
  return { status: "success", message: "Note interne enregistrée." };
}

export async function deleteReviewAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("reviews.manage");
  try {
    await deleteReview(s.ctx, str(f, "id"));
  } catch (e) {
    return fail(e);
  }
  refresh();
  redirect("/reputation");
}

export async function settingsAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("reviews.manage");
  try {
    await saveSettings(s.ctx, str(f, "establishmentId"), {
      reviewUrl: str(f, "reviewUrl"),
      signature: str(f, "signature"),
      inchanges: champsInchanges(f),
    });
  } catch (e) {
    return fail(e);
  }
  refresh();
  return { status: "success", message: "Réglages enregistrés." };
}

/** « Je m'en occupe », « Transmettre à… » ou retrait de la transmission. */
export async function assignReviewAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("reviews.manage");
  const to = str(f, "to");
  // Retrait seulement sur demande explicite : « Transmettre » sans personne choisie ne doit rien effacer.
  if (!to) return { status: "error", message: "Choisissez la personne à qui transmettre l'avis." };
  let stopped;
  try {
    const vu = f.get("vu");
    ({ stopped } = await assignReview(
      s.ctx,
      str(f, "id"),
      to === "moi" ? s.ctx.userId : to === "retirer" ? null : to,
      undefined,
      undefined,
      typeof vu === "string" ? vu : undefined,
    ));
  } catch (e) {
    return fail(e);
  }
  refresh();
  return {
    status: "success",
    message:
      (to === "retirer" ? "Transmission retirée." : to === "moi" ? "Cet avis est pour vous." : "Avis transmis.") +
      (stopped ? " La réponse automatique prévue ne partira pas." : ""),
  };
}
