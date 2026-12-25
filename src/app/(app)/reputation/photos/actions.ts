"use server";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { MediaError, setMediaArchived, updateMedia, uploadMedia } from "@/lib/services/marketing/media";
import {
  ListingPhotoError,
  removePhotoFromListing,
  sendPhotoToListing,
} from "@/lib/services/marketing/google-listing-photos";
import { changedByOther } from "@/lib/services/core/edit-conflict";
import { octetsRecus } from "@/lib/services/core/fichiers-recus";
import type { FormState } from "@/components/ui/action-form";
import { asForm } from "@/lib/web/action-args";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown, what: string): FormState {
  if (e instanceof MediaError || e instanceof ListingPhotoError || e instanceof PermissionDeniedError)
    return { status: "error", message: e.message };
  console.error("[photos Google]", e instanceof Error ? e.name : "erreur");
  return { status: "error", message: `Erreur technique : ${what}` };
}

/** Une photo par appel (limite de 5 Mo des envois) : la page envoie les photos choisies l'une après l'autre. */
export async function uploadGooglePhotoAction(
  f: FormData,
): Promise<{ ok: true; id: string } | { ok: false; message: string }> {
  f = asForm(f);
  const s = await requirePage("marketing.manage");
  const file = f.get("photo");
  if (!(file instanceof File) || !file.size) return { ok: false, message: "Choisissez une photo." };
  try {
    const title = (file.name || "Photo").replace(/\.[a-z0-9]+$/i, "").slice(0, 120) || "Photo";
    const { id } = await uploadMedia(s.ctx, {
      bytes: await octetsRecus(file),
      title,
      tags: "google",
      establishmentId: str(f, "establishmentId") || null,
    });
    revalidatePath("/reputation/photos");
    return { ok: true, id };
  } catch (e) {
    const r = fail(e, "la photo n'a pas été ajoutée.");
    return { ok: false, message: (r.status === "error" && r.message) || "Erreur." };
  }
}

export async function renameGooglePhotoAction(_: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("marketing.manage");
  const autre = await changedByOther(
    s.ctx,
    { entityType: "media_asset", entityId: str(f, "id"), action: "media.update", label: "le titre de cette photo" },
    f,
  );
  if (autre) return { status: "error", message: autre };
  try {
    await updateMedia(s.ctx, str(f, "id"), { title: str(f, "title") });
    revalidatePath("/reputation/photos");
    return { status: "success", message: "Titre enregistré." };
  } catch (e) {
    return fail(e, "le titre n'a pas été enregistré.");
  }
}

export async function archiveGooglePhotoAction(_: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("marketing.manage");
  try {
    await setMediaArchived(s.ctx, str(f, "id"), true);
    revalidatePath("/reputation/photos");
    return { status: "success", message: "Photo retirée. Vous pouvez la remettre en bas de la page." };
  } catch (e) {
    return fail(e, "la photo n'a pas été retirée.");
  }
}

export async function restoreGooglePhotoAction(_: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("marketing.manage");
  try {
    await setMediaArchived(s.ctx, str(f, "id"), false);
    revalidatePath("/reputation/photos");
    return { status: "success", message: "Photo remise." };
  } catch (e) {
    return fail(e, "la photo n'a pas été remise.");
  }
}

/** Envoi public sur la fiche Google, confirmé à l'écran. */
export async function sendToListingAction(_: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("reviews.manage");
  try {
    await sendPhotoToListing(s.ctx, {
      establishmentId: str(f, "establishmentId"),
      mediaId: str(f, "id"),
      category: str(f, "category"),
    });
    return { status: "success", message: "Photo ajoutée à votre fiche. Google peut mettre un moment à l'afficher." };
  } catch (e) {
    return fail(e, "la photo n'a pas été ajoutée à la fiche.");
  } finally {
    revalidatePath("/reputation/photos");
  }
}

export async function removeFromListingAction(_: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("reviews.manage");
  try {
    await removePhotoFromListing(s.ctx, { establishmentId: str(f, "establishmentId"), mediaId: str(f, "id") });
    return { status: "success", message: "Photo retirée de votre fiche Google." };
  } catch (e) {
    return fail(e, "la photo n'a pas été retirée de la fiche.");
  } finally {
    revalidatePath("/reputation/photos");
  }
}
