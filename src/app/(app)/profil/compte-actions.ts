"use server";
import { DomainError } from "@/lib/errors";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { clearSessionCookie, currentSession, requestMeta, requirePage, takePushDeviceCookie } from "@/lib/auth/session";
import { AccountError } from "@/lib/services/account/account";
import { deleteMyAccount, renameAccount } from "@/lib/services/account/my-account";
import { PHOTO_MAX_BYTES, removeProfilePhoto, saveProfilePhoto } from "@/lib/services/account/profile-photo";
import { octetsRecus } from "@/lib/services/core/fichiers-recus";
import type { FormState } from "@/components/ui/action-form";
import { asForm } from "@/lib/web/action-args";
import { deliverAfterResponse } from "@/lib/web/mail-after";

/** Actions de Mon compte ouvertes à tous les comptes, salariés compris (audit 360° du 23/12/2026). */
function refused(e: unknown): FormState {
  if (e instanceof DomainError) return { status: "error", message: e.message };
  console.error("[mon-compte]", e);
  return { status: "error", message: "Erreur technique : rien n'a été modifié. Réessayez dans un instant." };
}

export async function renameAccountAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage();
  try {
    await renameAccount(s.user.id, { name: String(f.get("name") ?? "") }, await requestMeta());
  } catch (e) {
    return refused(e);
  }
  revalidatePath("/", "layout");
  return { status: "success", message: "Votre nom est enregistré." };
}

export async function savePhotoAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage();
  const file = f.get("photo");
  if (!(file instanceof File) || !file.size) return { status: "error", message: "Choisissez une photo." };
  if (file.size > PHOTO_MAX_BYTES) return { status: "error", message: "Photo trop lourde : 5 Mo au plus." };
  try {
    await saveProfilePhoto(s.user.id, await octetsRecus(file), await requestMeta());
  } catch (e) {
    return refused(e);
  }
  revalidatePath("/", "layout");
  return { status: "success", message: "Photo enregistrée." };
}

export async function removePhotoAction(_p: FormState, _f: FormData): Promise<FormState> {
  const s = await requirePage();
  try {
    await removeProfilePhoto(s.user.id, await requestMeta());
  } catch (e) {
    return refused(e);
  }
  revalidatePath("/", "layout");
  return { status: "success", message: "Photo retirée." };
}

export async function deleteAccountAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  // Accès retiré par le restaurant : la personne supprime son compte depuis « Votre accès est fermé » (C18-047).
  const open = await currentSession();
  const s = open && !open.tablet && !open.ctx ? open : await requirePage();
  try {
    const r = await deleteMyAccount(
      s.user.id,
      { password: String(f.get("password") ?? "").slice(0, 256), confirm: String(f.get("confirm") ?? "") },
      await requestMeta(),
    );
    for (const org of r.mailOrganizationIds) deliverAfterResponse(org);
  } catch (e) {
    return refused(e);
  }
  await takePushDeviceCookie();
  await clearSessionCookie();
  redirect("/login?compte=supprime");
}
