/**
 * Fichiers de passage qu'une autre copie du serveur doit pouvoir relire (audit 360° du 25/12/2026, C12-125) : morceaux d'un
 * envoi lourd, travaux et résultats d'AltairPDF. Sur une machine, le dossier temporaire suffit. Avec plusieurs serveurs,
 * ALTAIR_DOSSIER_PARTAGE désigne un dossier monté sur tous : sinon un envoi en morceaux échoue dès que deux morceaux
 * n'arrivent pas au même serveur. Serveur seulement.
 */
import { randomUUID } from "node:crypto";
import { rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

type Env = Record<string, string | undefined>;

export const dossierPartage = (precis: string | undefined, env: Env = process.env): string =>
  precis || env.ALTAIR_DOSSIER_PARTAGE?.trim() || tmpdir();

/** Vrai si le dossier partagé est réglé et accepte une écriture. */
export async function dossierPartageOk(env: Env = process.env): Promise<boolean> {
  const dossier = env.ALTAIR_DOSSIER_PARTAGE?.trim();
  if (!dossier) return false;
  const essai = join(dossier, `.altair-essai-${randomUUID()}`);
  try {
    await writeFile(essai, "");
    await rm(essai, { force: true });
    return true;
  } catch {
    return false;
  }
}
