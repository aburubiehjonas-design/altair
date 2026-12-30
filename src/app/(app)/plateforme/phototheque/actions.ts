"use server";
import { DomainError } from "@/lib/errors";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PlatformAccessError } from "@/lib/services/platform/platform";
import {
  LibraryError,
  addLibraryPhotos,
  addLibraryProduct,
  createLibraryFolder,
  deleteLibraryFolder,
  deleteLibraryPhotos,
  moveLibraryPhotos,
  renameLibraryFolder,
  updateLibraryPhoto,
  type LibraryAddResult,
} from "@/lib/services/purchasing/product-photo-library";
import { octetsRecus } from "@/lib/services/core/fichiers-recus";
import { asForm } from "@/lib/web/action-args";

export type LibraryAddState = ({ ok: true } & LibraryAddResult) | { ok: false; message: string };

/** Une partie des images du ZIP (moins de 5 Mo par envoi), v0.366. */
export async function addLibraryPhotosAction(f: FormData): Promise<LibraryAddState> {
  f = asForm(f);
  const s = await requirePage();
  const images: { file: string; bytes: Uint8Array }[] = [];
  for (const [k, v] of f.entries())
    if (k.startsWith("img:") && v instanceof File) images.push({ file: k.slice(4), bytes: await octetsRecus(v) });
  try {
    const r = await addLibraryPhotos(s.user.id, images);
    revalidatePath("/plateforme/phototheque");
    return { ok: true, ...r };
  } catch (e) {
    if (e instanceof PlatformAccessError) return { ok: false, message: "Réservé à l'administration ALTAIR." };
    if (e instanceof DomainError) return { ok: false, message: e.message };
    console.error("[phototheque]", e);
    return { ok: false, message: "Erreur technique, envoi arrêté. Relancez : les photos déjà ajoutées sont gardées." };
  }
}

export type LibraryManageState = { ok: boolean; message: string };

/** Gestion de la photothèque (v0.440) : une action serveur pour chaque geste, message court en retour. */
async function manage(run: (userId: string) => Promise<string>): Promise<LibraryManageState> {
  const s = await requirePage();
  try {
    const message = await run(s.user.id);
    revalidatePath("/plateforme/phototheque");
    return { ok: true, message };
  } catch (e) {
    if (e instanceof PlatformAccessError) return { ok: false, message: "Réservé à l'administration ALTAIR." };
    if (e instanceof LibraryError) return { ok: false, message: e.message };
    console.error("[phototheque]", e);
    return { ok: false, message: "Erreur technique : rien n'a été modifié." };
  }
}
const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;
const ids = (f: FormData) => f.getAll("ids").map(String);

export async function moveLibraryPhotosAction(f: FormData) {
  f = asForm(f);
  return manage(
    async (u) =>
      `${plural(await moveLibraryPhotos(u, ids(f), String(f.get("folder") ?? "")), "photo déplacée", "photos déplacées")}.`,
  );
}
export async function deleteLibraryPhotosAction(f: FormData) {
  f = asForm(f);
  return manage(
    async (u) => `${plural(await deleteLibraryPhotos(u, ids(f)), "photo supprimée", "photos supprimées")}.`,
  );
}
export async function createLibraryFolderAction(f: FormData) {
  f = asForm(f);
  return manage(async (u) => {
    await createLibraryFolder(u, String(f.get("label") ?? ""));
    return "Catégorie créée.";
  });
}
export async function renameLibraryFolderAction(f: FormData) {
  f = asForm(f);
  return manage(async (u) => {
    await renameLibraryFolder(u, String(f.get("folder") ?? ""), String(f.get("label") ?? ""));
    return "Catégorie renommée.";
  });
}
export async function deleteLibraryFolderAction(f: FormData) {
  f = asForm(f);
  return manage(async (u) => {
    const n = await deleteLibraryFolder(u, String(f.get("folder") ?? ""), String(f.get("moveTo") ?? ""));
    return n ? `Catégorie supprimée, ${plural(n, "photo déplacée", "photos déplacées")}.` : "Catégorie supprimée.";
  });
}
export async function updateLibraryPhotoAction(f: FormData) {
  f = asForm(f);
  return manage(async (u) => {
    await updateLibraryPhoto(u, String(f.get("id") ?? ""), {
      name: String(f.get("name") ?? ""),
      aliases: String(f.get("aliases") ?? ""),
      folder: String(f.get("folder") ?? ""),
    });
    return "Produit enregistré.";
  });
}
export async function addLibraryProductAction(f: FormData) {
  f = asForm(f);
  return manage(async (u) => {
    const photo = f.get("photo");
    if (!(photo instanceof File) || !photo.size) throw new LibraryError("Choisissez une photo.");
    await addLibraryProduct(u, {
      name: String(f.get("name") ?? ""),
      folder: String(f.get("folder") ?? ""),
      bytes: await octetsRecus(photo),
    });
    return "Produit ajouté : sa photo s'affiche déjà dans les comptes.";
  });
}
