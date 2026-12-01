"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import {
  SocialError, approvePost, attachPostImage, cancelPost, disconnectMeta, retryPost, saveMetaConnection, saveSocialSettings, schedulePost, updatePost,
} from "@/lib/services/social";
import type { FormState } from "@/components/ui/action-form";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
const on = (f: FormData, k: string) => f.get(k) === "on" || f.get(k) === "1";
function fail(e: unknown): FormState {
  if (e instanceof ZodError) return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof SocialError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[réseaux sociaux]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
}
const done = (message: string): FormState => { revalidatePath("/reseaux-sociaux", "layout"); return { status: "success", message }; };

export async function scheduleAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  try {
    await schedulePost(s.ctx, { visualId: str(f, "visualId"), networks: f.getAll("networks").map(String), caption: str(f, "caption"), scheduledAt: str(f, "scheduledAt") });
  } catch (e) { return fail(e); }
  revalidatePath("/reseaux-sociaux", "layout");
  redirect("/reseaux-sociaux?ok=1");
}

export async function updatePostAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  try { await updatePost(s.ctx, str(f, "id"), { networks: f.getAll("networks").map(String), caption: str(f, "caption"), scheduledAt: str(f, "scheduledAt") }); } catch (e) { return fail(e); }
  return done("Publication modifiée.");
}

export async function approvePostAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  try { await approvePost(s.ctx, str(f, "id")); } catch (e) { return fail(e); }
  return done("Publication validée : elle partira à l'heure prévue dès que l'accès Meta sera actif.");
}

export async function cancelPostAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  try { await cancelPost(s.ctx, str(f, "id")); } catch (e) { return fail(e); }
  return done("Publication annulée.");
}

export async function retryPostAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  try { await retryPost(s.ctx, str(f, "id")); } catch (e) { return fail(e); }
  return done("Nouvel essai programmé.");
}

/** Image PNG dessinée par le navigateur (rendu automatique du calendrier). */
export async function attachImageAction(id: string, f: FormData): Promise<{ ok: boolean; message: string | null }> {
  const s = await requirePage("marketing.manage");
  try {
    const file = f.get("image");
    if (!(file instanceof File)) throw new SocialError("Image absente.");
    await attachPostImage(s.ctx, id, new Uint8Array(await file.arrayBuffer()));
  } catch (e) { const r = fail(e); return { ok: false, message: r.message }; }
  revalidatePath("/reseaux-sociaux", "layout");
  return { ok: true, message: null };
}

export async function saveSettingsAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  try {
    await saveSocialSettings(s.ctx, str(f, "establishmentId"), {
      networks: f.getAll("networks").map(String), requireApproval: on(f, "requireApproval"),
      autoMenu: on(f, "autoMenu"), menuTime: str(f, "menuTime"), autoEvents: on(f, "autoEvents"), eventTime: str(f, "eventTime"), closureDaysBefore: str(f, "closureDaysBefore"),
      autoReviews: on(f, "autoReviews"), reviewMinRating: str(f, "reviewMinRating"), reviewTime: str(f, "reviewTime"), hashtags: str(f, "hashtags"),
      maxPostsPerDay: str(f, "maxPostsPerDay") || "2", repeatDays: str(f, "repeatDays") || "14", autoBestTimes: on(f, "autoBestTimes"),
    });
  } catch (e) { return fail(e); }
  return done("Réglages enregistrés.");
}

export async function connectMetaAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("connect.manage");
  let r: { ok: boolean; error: string | null };
  try { r = await saveMetaConnection(s.ctx, str(f, "establishmentId"), str(f, "token"), str(f, "pageId")); } catch (e) { return fail(e); }
  revalidatePath("/reseaux-sociaux", "layout");
  return r.ok ? { status: "success", message: "Page Facebook reliée et vérifiée." } : { status: "error", message: `Jeton enregistré mais refusé par Meta : ${r.error}` };
}

export async function disconnectMetaAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("connect.manage");
  try { await disconnectMeta(s.ctx, str(f, "establishmentId")); } catch (e) { return fail(e); }
  return done("Connexion Meta retirée : le jeton est effacé.");
}
