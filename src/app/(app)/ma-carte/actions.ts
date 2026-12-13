"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { CardUploadError, putCardChunk, startCardUpload, takeCardUpload } from "@/lib/carte/upload-staging";
import {
  MenuCardError, archiveMenuCard, duplicateMenuCard, menuCardPublicUrl, menuLink, saveMenuCard, setMenuCardSchedule, setMenuCardOnline, setMenuCardSoldOut, uploadMenuCard,
} from "@/lib/services/menu-cards";
import { qrPath } from "@/lib/reputation/review-card";
import { setMenuGoogleAuto, type MenuGoogleState } from "@/lib/services/menu-google";
import { GoogleError } from "@/lib/google/business";
import type { CardSchedule } from "@/lib/carte/schedule";
import type { CardEdits } from "@/lib/carte/rules";
import type { CardLayout } from "@/lib/carte/layout";
import type { FormState } from "@/components/ui/action-form";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): FormState {
  if (e instanceof MenuCardError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[ma-carte]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
}

type UploadResult<T> = ({ ok: true } & T) | { ok: false; message: string };
function uploadFail(e: unknown): { ok: false; message: string } {
  if (e instanceof GoogleError) return { ok: false, message: e.message };
  if (e instanceof CardUploadError || e instanceof MenuCardError || e instanceof PermissionDeniedError) return { ok: false, message: e.message };
  console.error("[ma-carte] dépôt", e);
  return { ok: false, message: "Erreur technique : la carte n'a pas été enregistrée. Réessayez dans un instant." };
}

/**
 * Dépôt du PDF de la carte (v0.278), en trois temps pour accepter les cartes lourdes :
 * ouverture du dépôt, envoi des morceaux de 3 Mo, puis lecture page par page et création de la carte.
 */
export async function startMenuCardUploadAction(input: { size: number; fileName: string }): Promise<UploadResult<{ uploadId: string; chunks: number; chunkBytes: number }>> {
  const s = await requirePage("marketing.manage");
  try {
    return { ok: true, ...(await startCardUpload({ organizationId: s.ctx.organizationId, userId: s.ctx.userId }, input)) };
  } catch (e) { return uploadFail(e); }
}

export async function putMenuCardChunkAction(f: FormData): Promise<UploadResult<object>> {
  const s = await requirePage("marketing.manage");
  try {
    const chunk = f.get("chunk");
    if (!(chunk instanceof Blob)) return { ok: false, message: "Envoi incomplet : redéposez la carte." };
    await putCardChunk({ organizationId: s.ctx.organizationId, userId: s.ctx.userId }, str(f, "uploadId"), Number(str(f, "index")), new Uint8Array(await chunk.arrayBuffer()));
    return { ok: true };
  } catch (e) { return uploadFail(e); }
}

export async function finishMenuCardUploadAction(input: { uploadId: string; establishmentId: string; title: string; season: string }): Promise<UploadResult<{ id: string }>> {
  let id: string;
  const s = await requirePage("marketing.manage");
  try {
    const { bytes, fileName } = await takeCardUpload({ organizationId: s.ctx.organizationId, userId: s.ctx.userId }, input.uploadId);
    id = await uploadMenuCard(s.ctx, { establishmentId: input.establishmentId, fileName, bytes, title: input.title, season: input.season });
  } catch (e) { return uploadFail(e); }
  revalidatePath("/ma-carte");
  return { ok: true, id };
}

/** Appelée par l'éditeur : textes modifiés, titre et saison. */
export async function saveMenuCardAction(id: string, input: { edits: CardEdits; layout?: CardLayout; title: string; season: string }): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  try { await saveMenuCard(s.ctx, id, input); } catch (e) { return fail(e); }
  revalidatePath("/ma-carte");
  revalidatePath(`/ma-carte/${id}`);
  return { status: "success", message: "Carte enregistrée." };
}

export async function duplicateMenuCardAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  let id: string;
  try { id = await duplicateMenuCard(s.ctx, str(f, "id"), { season: str(f, "season") || undefined, title: str(f, "title") }); } catch (e) { return fail(e); }
  revalidatePath("/ma-carte");
  redirect(`/ma-carte/${id}`);
}

export async function archiveMenuCardAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  try { await archiveMenuCard(s.ctx, str(f, "id")); } catch (e) { return fail(e); }
  revalidatePath("/ma-carte");
  redirect("/ma-carte");
}

/** Carte en ligne (v0.379) : met en ligne ou retire ; rend l'adresse et le dessin du QR code. */
export async function setMenuCardOnlineAction(id: string, on: boolean): Promise<UploadResult<{ url: string | null; qr: { d: string; size: number } | null }>> {
  const s = await requirePage("marketing.manage");
  try {
    const token = await setMenuCardOnline(s.ctx, id, on);
    revalidatePath("/ma-carte");
    revalidatePath(`/ma-carte/${id}`);
    const url = token ? menuCardPublicUrl(token) : null;
    return { ok: true, url, qr: url ? qrPath(url) : null };
  } catch (e) { return uploadFail(e); }
}

/** Plat épuisé aujourd'hui (v0.379), enregistré tout de suite. */
export async function setMenuCardSoldOutAction(id: string, itemId: string, on: boolean): Promise<UploadResult<{ ids: string[] }>> {
  const s = await requirePage("marketing.manage");
  try {
    const ids = await setMenuCardSoldOut(s.ctx, id, itemId, on);
    revalidatePath("/ma-carte");
    return { ok: true, ids };
  } catch (e) { return uploadFail(e); }
}

/** Dates de la carte (v0.396) : raccourci (« ete »…), dates tapées, ou rien (toute l'année). Enregistré tout de suite. */
export async function setMenuCardScheduleAction(id: string, input: { preset?: string; from?: string; to?: string; yearly?: boolean }): Promise<UploadResult<{ schedule: CardSchedule | null }>> {
  const s = await requirePage("marketing.manage");
  try {
    const schedule = await setMenuCardSchedule(s.ctx, id, input);
    revalidatePath("/ma-carte");
    revalidatePath(`/ma-carte/${id}`);
    return { ok: true, schedule };
  } catch (e) { return uploadFail(e); }
}

/** Lien permanent de la carte du jour (v0.396), créé au premier clic ; rend l'adresse et le QR code. */
export async function createMenuLinkAction(establishmentId: string): Promise<UploadResult<{ url: string; qr: { d: string; size: number } }>> {
  const s = await requirePage("marketing.manage");
  try {
    const l = await menuLink(s.ctx, establishmentId, { create: true });
    revalidatePath("/ma-carte");
    return { ok: true, url: l.url!, qr: qrPath(l.url!) };
  } catch (e) { return uploadFail(e); }
}

/** Interrupteur « Sur Google » (v0.396) : activé, la carte du jour part sur la fiche Google, puis à chaque changement. */
export async function setMenuGoogleAction(establishmentId: string, on: boolean): Promise<UploadResult<{ state: MenuGoogleState }>> {
  const s = await requirePage("marketing.manage");
  try {
    const state = await setMenuGoogleAuto(s.ctx, establishmentId, on);
    revalidatePath("/ma-carte");
    return { ok: true, state };
  } catch (e) { return uploadFail(e); }
}
