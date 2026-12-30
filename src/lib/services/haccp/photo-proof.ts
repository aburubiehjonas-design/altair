/**
 * Photo de preuve (v0.127) : listes de contrôle, tâches, caisse, cahier de liaison, incidents.
 * Même règle que les pannes : 5 Mo au plus, JPEG, PNG ou WebP reconnus par leur signature (jamais par le nom du fichier).
 */
import { HaccpError } from "@/lib/haccp/errors";
import { sniffMime } from "@/lib/services/team/employee-commun";

export const MAX_PROOF_PHOTO = 5 * 1024 * 1024;

/** Photo facultative : null si absente ; sinon les octets et le type reconnu. Lève une erreur lisible si refusée. */
export function proofPhoto(
  bytes: Uint8Array | null | undefined,
  label = "La photo",
): { data: Buffer; mime: string } | null {
  if (!bytes || !bytes.length) return null;
  if (bytes.length > MAX_PROOF_PHOTO) throw new HaccpError(`${label} est trop lourde : 5 Mo au maximum.`);
  const mime = sniffMime(bytes);
  if (!mime || !mime.startsWith("image/")) throw new HaccpError(`${label} doit être une image JPEG, PNG ou WebP.`);
  return { data: Buffer.from(bytes), mime };
}

/** Même règle, sans refus : la photo pourrait-elle être enregistrée ? */
export const photoLisible = (bytes: Uint8Array): boolean =>
  bytes.length > 0 && bytes.length <= MAX_PROOF_PHOTO && !!sniffMime(bytes)?.startsWith("image/");

/** En-têtes communs pour servir une photo privée. */
export const photoHeaders = (mime: string) => ({
  "Content-Type": mime,
  "Cache-Control": "private, max-age=3600",
  "X-Content-Type-Options": "nosniff",
  "Content-Disposition": "inline",
});

/**
 * Visage ou signature d'une personne : jamais gardé par le navigateur (audit 360°, C13-054). Sur un ordinateur partagé, l'image
 * restait lisible une heure après la déconnexion.
 */
export const personalPhotoHeaders = (mime: string) => ({ ...photoHeaders(mime), "Cache-Control": "private, no-store" });
