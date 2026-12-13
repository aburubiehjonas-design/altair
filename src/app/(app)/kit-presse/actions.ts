"use server";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { PressKitError, addKitPhotos, kitPublicUrl, removeKitPhoto, saveKitPitch, setKitShared } from "@/lib/services/press-kit";
import type { FormState } from "@/components/ui/action-form";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): FormState {
  if (e instanceof PressKitError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[kit presse]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
}

export async function shareKitAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  const on = str(f, "on") === "1";
  let token: string | null;
  try { token = await setKitShared(s.ctx, str(f, "establishmentId"), on); } catch (e) { return fail(e); }
  revalidatePath("/kit-presse");
  return token ? { status: "success", message: "Kit partagé.", link: kitPublicUrl(token), linkLabel: "Lien du kit :" } : { status: "success", message: "Partage arrêté." };
}

export async function kitPitchAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  try { await saveKitPitch(s.ctx, str(f, "establishmentId"), str(f, "pitch")); } catch (e) { return fail(e); }
  revalidatePath("/kit-presse");
  return { status: "success", message: "Enregistré." };
}

/** Une photo par appel (limite d'envoi de 5 Mo) : l'écran envoie les photos choisies l'une après l'autre. */
export async function kitPhotoAction(f: FormData): Promise<{ ok: boolean; message?: string }> {
  const s = await requirePage("marketing.manage");
  const file = f.get("photo");
  if (!(file instanceof File) || file.size === 0) return { ok: false, message: "Choisissez une photo." };
  try { await addKitPhotos(s.ctx, str(f, "establishmentId"), [new Uint8Array(await file.arrayBuffer())]); } catch (e) { return { ok: false, message: fail(e).message ?? undefined }; }
  revalidatePath("/kit-presse");
  return { ok: true };
}

export async function removeKitPhotoAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  try { await removeKitPhoto(s.ctx, str(f, "establishmentId"), str(f, "photoId")); } catch (e) { return fail(e); }
  revalidatePath("/kit-presse");
  return { status: "idle", message: null };
}
