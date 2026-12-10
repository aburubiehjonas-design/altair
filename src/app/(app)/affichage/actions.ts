"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { PosterError, archivePoster, createPoster, duplicatePoster, savePoster, type PosterInput } from "@/lib/services/posters";
import { MediaError, uploadMedia } from "@/lib/services/media";
import { todayParis } from "@/lib/web/scope";
import type { FormState } from "@/components/ui/action-form";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): FormState {
  if (e instanceof ZodError) return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof PosterError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[affichage]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
}

export async function createPosterAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  let id: string;
  try {
    id = await createPoster(s.ctx, { establishmentId: str(f, "establishmentId"), template: str(f, "template"), date: str(f, "date"), time: str(f, "time"), format: str(f, "format"), prompt: str(f, "prompt"), backgroundId: str(f, "backgroundId"), today: todayParis() });
  } catch (e) { return fail(e); }
  revalidatePath("/affichage");
  redirect(`/affichage/${id}`);
}

/** Appelée directement par l'éditeur (enregistrer, puis télécharger le PDF de ce qui est enregistré). */
export async function savePosterAction(id: string, input: PosterInput): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  try { await savePoster(s.ctx, id, input); } catch (e) { return fail(e); }
  revalidatePath("/affichage");
  return { status: "success", message: "Affiche enregistrée." };
}

export async function duplicatePosterAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  let id: string;
  try { id = await duplicatePoster(s.ctx, str(f, "id")); } catch (e) { return fail(e); }
  revalidatePath("/affichage");
  redirect(`/affichage/${id}`);
}

export async function archivePosterAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  try { await archivePoster(s.ctx, str(f, "id")); } catch (e) { return fail(e); }
  revalidatePath("/affichage");
  redirect("/affichage");
}

/** Photo envoyée depuis l'éditeur : rangée dans la médiathèque de l'établissement (mot-clé « affichage »). */
export async function uploadPosterPhotoAction(f: FormData): Promise<{ ok: true; photo: { id: string; title: string; url: string } } | { ok: false; message: string }> {
  const s = await requirePage("marketing.manage");
  const file = f.get("photo");
  if (!(file instanceof File) || !file.size) return { ok: false, message: "Choisissez une photo." };
  try {
    const title = (file.name || "Photo").replace(/\.[a-z0-9]+$/i, "").slice(0, 120) || "Photo";
    const r = await uploadMedia(s.ctx, { bytes: new Uint8Array(await file.arrayBuffer()), title, tags: "affichage", establishmentId: str(f, "establishmentId") || null });
    revalidatePath("/affichage");
    return { ok: true, photo: { id: r.id, title, url: `/media/${r.id}` } };
  } catch (e) {
    if (e instanceof MediaError || e instanceof PosterError || e instanceof PermissionDeniedError) return { ok: false, message: e.message };
    console.error("[affichage]", e);
    return { ok: false, message: "Erreur technique : la photo n'a pas été ajoutée." };
  }
}
