"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import {
  InfluenceError, addInfluencer, addKitPhotos, addWalkIn, archiveInfluencer, kitPublicUrl, removeKitPhoto, saveKitPitch,
  setInfluencerStatus, setKitShared, updateInfluencer,
} from "@/lib/services/influencers";
import { isStatus } from "@/lib/influence/rules";
import type { FormState } from "@/components/ui/action-form";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): FormState {
  if (e instanceof InfluenceError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[influenceurs]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
}
const fields = (f: FormData) => ({ name: str(f, "name"), profile: str(f, "profile"), visitOn: str(f, "visitOn"), offer: str(f, "offer"), offerValue: str(f, "offerValue"), contentUrl: str(f, "contentUrl") });

export async function addInfluencerAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  let id: string;
  try { id = await addInfluencer(s.ctx, str(f, "establishmentId"), fields(f)); } catch (e) { return fail(e); }
  revalidatePath("/influenceurs");
  redirect(`/influenceurs/${id}`);
}

export async function updateInfluencerAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  try { await updateInfluencer(s.ctx, str(f, "id"), fields(f)); } catch (e) { return fail(e); }
  revalidatePath("/influenceurs");
  return { status: "success", message: "Enregistré." };
}

export async function statusAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  const st = str(f, "status");
  if (!isStatus(st)) return { status: "error", message: "Statut invalide." };
  try { await setInfluencerStatus(s.ctx, str(f, "id"), st); } catch (e) { return fail(e); }
  revalidatePath("/influenceurs");
  return { status: "success", message: "Enregistré." };
}

export async function walkInAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  try { await addWalkIn(s.ctx, str(f, "id"), str(f, "delta") === "-1" ? -1 : 1); } catch (e) { return fail(e); }
  revalidatePath("/influenceurs");
  return { status: "idle", message: null };
}

export async function archiveAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  try { await archiveInfluencer(s.ctx, str(f, "id")); } catch (e) { return fail(e); }
  revalidatePath("/influenceurs");
  redirect("/influenceurs");
}

export async function shareKitAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  const on = str(f, "on") === "1";
  let token: string | null;
  try { token = await setKitShared(s.ctx, str(f, "establishmentId"), on); } catch (e) { return fail(e); }
  revalidatePath("/influenceurs/kit");
  return token ? { status: "success", message: "Kit partagé.", link: kitPublicUrl(token), linkLabel: "Lien du kit :" } : { status: "success", message: "Kit retiré." };
}

export async function kitPitchAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  try { await saveKitPitch(s.ctx, str(f, "establishmentId"), str(f, "pitch")); } catch (e) { return fail(e); }
  revalidatePath("/influenceurs/kit");
  return { status: "success", message: "Enregistré." };
}

/** Une photo par appel (limite d'envoi de 5 Mo) : l'écran envoie les photos choisies l'une après l'autre. */
export async function kitPhotoAction(f: FormData): Promise<{ ok: boolean; message?: string }> {
  const s = await requirePage("marketing.manage");
  const file = f.get("photo");
  if (!(file instanceof File) || file.size === 0) return { ok: false, message: "Choisissez une photo." };
  try { await addKitPhotos(s.ctx, str(f, "establishmentId"), [new Uint8Array(await file.arrayBuffer())]); } catch (e) { return { ok: false, message: fail(e).message ?? undefined }; }
  revalidatePath("/influenceurs/kit");
  return { ok: true };
}

export async function removeKitPhotoAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  try { await removeKitPhoto(s.ctx, str(f, "establishmentId"), str(f, "photoId")); } catch (e) { return fail(e); }
  revalidatePath("/influenceurs/kit");
  return { status: "idle", message: null };
}
