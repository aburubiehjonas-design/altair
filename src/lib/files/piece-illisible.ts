/**
 * Archive d'un salarié ou d'un contrôle avec un fichier illisible dans la base (clé changée, contenu abîmé) : l'archive se
 * coupait à ce fichier et tout le reste était perdu. À sa place, un court texte le dit ; les autres fichiers sont remis (C13-153).
 */
import type { ZipEntry } from "@/lib/files/zip";
import { estFichierIllisible } from "@/lib/team/file-crypt";

const FIN = "-illisible.txt";

/** Nom du fichier remplacé par un avis, `null` pour un vrai fichier. */
export const fichierRemplace = (name: string): string | null =>
  name.endsWith(FIN) ? name.slice(0, -FIN.length) : null;

/** Le fichier lu, son avis s'il est illisible, ou `null` s'il n'existe plus. Une panne de la base remonte toujours. */
export async function pieceOuAvis(
  name: string,
  lire: () => Uint8Array | null | undefined | Promise<Uint8Array | null | undefined>,
): Promise<ZipEntry | null> {
  try {
    const b = await lire();
    return b ? { name, bytes: new Uint8Array(b.buffer, b.byteOffset, b.byteLength) } : null;
  } catch (e) {
    if (!estFichierIllisible(e)) throw e;
    console.error("[archive] fichier illisible, remplacé par un avis", e);
    const texte = `Ce fichier n'a pas pu être relu et manque dans l'archive : ${name.split("/").pop()}\nRedéposez-le dans ALTAIR, ou demandez-le à la personne qui l'a.\n`;
    return { name: `${name}${FIN}`, bytes: new TextEncoder().encode(texte), compress: true };
  }
}
