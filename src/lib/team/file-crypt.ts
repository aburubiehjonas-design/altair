/**
 * Pièces d'identité et documents de santé des salariés chiffrés dans la base (audit 60 métiers A-06, v0.558 ; RGPD art. 32,
 * comme le NIR et l'IBAN). AES-256-GCM avec ALTAIR_ENCRYPTION_KEY (src/lib/auth/secret-box.ts). Le contenu chiffré commence
 * par un repère : un fichier d'avant (en clair) se relit tel quel. Sans clé sur le serveur, le fichier est rangé en clair
 * (environnement de test), jamais perdu.
 * Audit sécurité N-06 (v0.593) : TOUTES les pièces des salariés sont chiffrées (contrats, bulletins, « Autre »…), plus
 * seulement identité et santé : une pièce mal rangée ne reste plus en clair.
 */
import { encryptionAvailable, open, seal } from "@/lib/auth/secret-box";

const MAGIC = Buffer.from("ALTAIR-CHIFFRE-1:", "utf8");
export const FILE_SEAL_MAGIC = MAGIC;

export const isSealedFile = (data: Uint8Array) =>
  data.length > MAGIC.length && Buffer.from(data.subarray(0, MAGIC.length)).equals(MAGIC);

/** Contenu à écrire dans employee_files.data (toutes catégories ; en clair seulement sans clé sur le serveur). */
export function sealFileData(bytes: Uint8Array): Buffer {
  if (!encryptionAvailable() || isSealedFile(bytes)) return Buffer.from(bytes);
  return Buffer.concat([MAGIC, Buffer.from(seal(Buffer.from(bytes).toString("base64")), "utf8")]);
}

/** Fichier chiffré que la clé du serveur n'ouvre pas : clé changée ou contenu abîmé. */
class FichierIllisible extends Error {
  override name = "FichierIllisible";
}
/** Comparé par le nom : la même classe existe en plusieurs copies dans les paquets de Next.js. */
export const estFichierIllisible = (e: unknown): boolean => e instanceof Error && e.name === "FichierIllisible";

/** Contenu lisible d'un fichier relu dans employee_files.data (chiffré ou non). */
export function openFileData(data: Uint8Array): Buffer {
  if (!isSealedFile(data)) return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  try {
    return Buffer.from(open(Buffer.from(data.subarray(MAGIC.length)).toString("utf8")), "base64");
  } catch (cause) {
    throw new FichierIllisible("Fichier chiffré illisible", { cause });
  }
}
