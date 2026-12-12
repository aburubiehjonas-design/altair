"use server";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PlatformAccessError } from "@/lib/services/platform";
import { addLibraryPhotos, deleteLibraryPhoto, type LibraryAddResult } from "@/lib/services/product-photo-library";
import type { FormState } from "@/components/ui/action-form";

export type LibraryAddState = ({ ok: true } & LibraryAddResult) | { ok: false; message: string };

/** Une partie des images du ZIP (moins de 5 Mo par envoi), v0.366. */
export async function addLibraryPhotosAction(f: FormData): Promise<LibraryAddState> {
  const s = await requirePage();
  const images: { file: string; bytes: Uint8Array }[] = [];
  for (const [k, v] of f.entries()) if (k.startsWith("img:") && v instanceof File) images.push({ file: k.slice(4), bytes: new Uint8Array(await v.arrayBuffer()) });
  try {
    const r = await addLibraryPhotos(s.user.id, images);
    revalidatePath("/plateforme/phototheque");
    return { ok: true, ...r };
  } catch (e) {
    if (e instanceof PlatformAccessError) return { ok: false, message: "Réservé à l'administration ALTAIR." };
    console.error("[phototheque]", e);
    return { ok: false, message: "Erreur technique : les photos n'ont pas été ajoutées." };
  }
}

export async function deleteLibraryPhotoAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage();
  try {
    const done = await deleteLibraryPhoto(s.user.id, String(f.get("id") ?? ""));
    revalidatePath("/plateforme/phototheque");
    return done ? { status: "success", message: "Photo retirée de la photothèque." } : { status: "error", message: "Photo introuvable." };
  } catch (e) {
    if (e instanceof PlatformAccessError) return { status: "error", message: "Réservé à l'administration ALTAIR." };
    console.error("[phototheque]", e);
    return { status: "error", message: "Erreur technique." };
  }
}
