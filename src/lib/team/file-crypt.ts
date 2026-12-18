/**
 * Pièces d'identité et documents de santé des salariés chiffrés dans la base (audit 60 métiers A-06, v0.558 ; RGPD art. 32,
 * comme le NIR et l'IBAN). AES-256-GCM avec ALTAIR_ENCRYPTION_KEY (src/lib/auth/secret-box.ts). Le contenu chiffré commence
 * par un repère : un fichier d'avant (en clair) se relit tel quel. Sans clé sur le serveur, le fichier est rangé en clair
 * (environnement de test), jamais perdu.
 */
import { encryptionAvailable, open, seal } from "@/lib/auth/secret-box";

const MAGIC = Buffer.from("ALTAIR-CHIFFRE-1:", "utf8");
/** Catégories chiffrées : identité (pièce d'identité, titre de séjour) et santé (arrêt maladie, justificatif médical). */
export const ENCRYPTED_FILE_CATEGORIES: ReadonlySet<string> = new Set(["identite", "sante"]);

export const isSealedFile = (data: Uint8Array) =>
  data.length > MAGIC.length && Buffer.from(data.subarray(0, MAGIC.length)).equals(MAGIC);

/** Contenu à écrire dans employee_files.data pour cette catégorie. */
export function sealFileData(category: string, bytes: Uint8Array): Buffer {
  if (!ENCRYPTED_FILE_CATEGORIES.has(category) || !encryptionAvailable()) return Buffer.from(bytes);
  return Buffer.concat([MAGIC, Buffer.from(seal(Buffer.from(bytes).toString("base64")), "utf8")]);
}

/** Contenu lisible d'un fichier relu dans employee_files.data (chiffré ou non). */
export function openFileData(data: Uint8Array): Buffer {
  if (!isSealedFile(data)) return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  return Buffer.from(open(Buffer.from(data.subarray(MAGIC.length)).toString("utf8")), "base64");
}
