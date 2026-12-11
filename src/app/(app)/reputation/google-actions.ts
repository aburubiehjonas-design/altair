"use server";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { GoogleError, setEstablishmentLocation, syncGoogleReviews } from "@/lib/services/google-business";
import { AUTOPUBLISH_CONFIRMATION, AutopublishError, LEVEL_KEYS, cancelScheduledReply, editScheduledReply, publishNow, replyToOldReviews, saveAutopublish } from "@/lib/services/review-autopublish";
import { ReputationPolicyError, saveReplyTexts } from "@/lib/services/reputation-policy";
import type { FormState } from "@/components/ui/action-form";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): FormState {
  if (e instanceof GoogleError || e instanceof AutopublishError || e instanceof ReputationPolicyError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[google]", e instanceof Error ? e.name : "erreur");
  return { status: "error", message: "Erreur technique : rien n'a été modifié." };
}
const refresh = () => revalidatePath("/reputation", "layout");

export async function setLocationAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("connect.manage");
  const loc = str(f, "location");
  try {
    const r = await setEstablishmentLocation(s.ctx, str(f, "establishmentId"), loc || null);
    refresh();
    return { status: "success", message: loc ? `Établissement Google relié.${r.reviewsDeleted ? ` ${r.reviewsDeleted} avis de l'ancienne fiche retirés.` : ""}` : "Établissement Google délié." };
  } catch (e) { return fail(e); }
}

export async function syncNowAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("reviews.manage");
  try {
    const r = await syncGoogleReviews(s.ctx, str(f, "establishmentId"));
    refresh();
    if (r.error) return { status: "error", message: r.error };
    return { status: "success", message: `${r.added} nouvel(s) avis, ${r.updated} mis à jour, ${r.linked} rattaché(s)${r.scheduled ? `, ${r.scheduled} réponse(s) prévue(s)` : ""}${r.blocked ? `, ${r.blocked} bloquée(s)` : ""}.` };
  } catch (e) { return fail(e); }
}

export async function saveAutopublishAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("reviews.manage");
  const levels = Object.fromEntries(LEVEL_KEYS.map((k) => [k, { enabled: f.get(`auto_${k}`) === "on", delayMinutes: str(f, `delay_${k}`) || "0" }]));
  try {
    const r = await saveAutopublish(s.ctx, str(f, "establishmentId"), { levels, confirmation: str(f, "confirmation") });
    refresh();
    return { status: "success", message: r.enabled.length ? `Publication automatique active pour : ${r.enabled.sort((a, b) => b - a).map((n) => `${n} ★`).join(", ")}.` : "Publication automatique désactivée." };
  } catch (e) { return fail(e); }
}

export async function editScheduledAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("reviews.manage");
  try { await editScheduledReply(s.ctx, str(f, "id"), str(f, "text")); } catch (e) { return fail(e); }
  refresh();
  return { status: "success", message: "Réponse prévue modifiée." };
}

export async function cancelScheduledAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("reviews.manage");
  try { await cancelScheduledReply(s.ctx, str(f, "id")); } catch (e) { return fail(e); }
  refresh();
  return { status: "success", message: "Publication annulée : rien ne sera publié pour cet avis." };
}

export async function publishNowAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("reviews.manage");
  try { await publishNow(s.ctx, str(f, "id")); } catch (e) { return fail(e); }
  refresh();
  return { status: "success", message: "Publication au prochain passage (dans 15 minutes au plus, entre 8 h et 22 h)." };
}

const parisTime = (d: Date) => new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" }).format(d).replace(":", " h ");

/**
 * Règles de réponses simplifiées (v0.327) : les 5 réponses (5 ★ à 1 ★) et l'interrupteur « Automatique ».
 * Automatique = chaque nouvel avis Google reçoit la réponse de sa note dès sa lecture (délai 0, de 8 h à 22 h).
 */
export async function saveReplyRulesAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("reviews.manage");
  const establishmentId = str(f, "establishmentId");
  const auto = f.get("auto") === "on";
  try {
    await saveReplyTexts(s.ctx, establishmentId, Object.fromEntries(LEVEL_KEYS.map((k) => [k, str(f, `text_${k}`)])));
  } catch (e) { return fail(e); }
  refresh();
  // Interrupteur seulement s'il change (ou pour remettre le délai à 0 quand il reste actif).
  if (auto || f.get("autoWas") === "on") {
    try {
      const levels = Object.fromEntries(LEVEL_KEYS.map((k) => [k, { enabled: auto, delayMinutes: 0 }]));
      await saveAutopublish(s.ctx, establishmentId, { levels, confirmation: auto ? AUTOPUBLISH_CONFIRMATION : "" });
    } catch (e) {
      const r = fail(e);
      return { status: "error", message: `Réponses enregistrées, mais le mode automatique n'a pas pu changer : ${r.message}` };
    }
    refresh();
  }
  return { status: "success", message: auto ? "Réponses enregistrées. Automatique : chaque nouvel avis reçoit votre réponse dès sa lecture." : "Réponses enregistrées." };
}

/** « Répondre à tous les anciens avis » (v0.327) : sans aperçu, à la demande de Jonas. */
export async function replyToOldReviewsAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("reviews.manage");
  try {
    const r = await replyToOldReviews(s.ctx, str(f, "establishmentId"));
    refresh();
    const plural = r.scheduled > 1 ? "s" : "";
    return { status: "success", message: `${r.scheduled} réponse${plural} en cours d'envoi sur Google (40 par minute, de 8 h à 22 h${r.scheduled > 40 ? `, fin vers ${parisTime(r.until)}` : ""}).${r.blocked ? ` ${r.blocked} bloquée(s) : mot interdit ou trop longue.` : ""}` };
  } catch (e) { return fail(e); }
}
