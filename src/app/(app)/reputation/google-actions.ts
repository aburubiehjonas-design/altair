"use server";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { GoogleError, setEstablishmentLocation, syncGoogleReviews } from "@/lib/services/google-business";
import { AutopublishError, LEVEL_KEYS, cancelScheduledReply, editScheduledReply, publishNow, saveAutopublish } from "@/lib/services/review-autopublish";
import type { FormState } from "@/components/ui/action-form";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): FormState {
  if (e instanceof GoogleError || e instanceof AutopublishError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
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
