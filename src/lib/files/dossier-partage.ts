/**
 * Fichiers de passage qu'une autre copie du serveur doit pouvoir relire (audit 360° du 25/12/2026, C12-125) : morceaux d'un
 * envoi lourd, travaux et résultats d'AltairPDF. Sur une machine, le dossier temporaire suffit. Avec plusieurs serveurs,
 * ALTAIR_DOSSIER_PARTAGE désigne un dossier monté sur tous : sinon un envoi en morceaux échoue dès que deux morceaux
 * n'arrivent pas au même serveur. Serveur seulement.
 */
import { randomUUID } from "node:crypto";
import { accessSync, constants, mkdirSync } from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";

type Env = Record<string, string | undefined>;

const essayes = new Map<string, boolean>();
/** Dossier créé au besoin et accessible en écriture ; essayé une seule fois par processus. */
function utilisable(dossier: string): boolean {
  let ok = essayes.get(dossier);
  if (ok === undefined) {
    try {
      mkdirSync(/* turbopackIgnore: true */ dossier, { recursive: true, mode: 0o700 });
      accessSync(/* turbopackIgnore: true */ dossier, constants.W_OK);
      ok = true;
    } catch (e) {
      ok = false;
      console.error("[fichiers de passage] dossier refusé, repli sur le dossier temporaire", e);
    }
    essayes.set(dossier, ok);
  }
  return ok;
}

/**
 * Dossier de travail de ce serveur (C12-347). En ligne, le dossier temporaire du conteneur est en mémoire et compte dans son
 * plafond de 3 Go : quelques gros PDF suffisaient à faire arrêter le serveur. ALTAIR_DOSSIER_PASSAGE le met sur le disque.
 */
export function dossierTravail(precis?: string, env: Env = process.env): string {
  if (precis) return precis;
  const passage = env.ALTAIR_DOSSIER_PASSAGE?.trim();
  return passage && isAbsolute(passage) && utilisable(passage) ? passage : tmpdir();
}

export const dossierPartage = (precis: string | undefined, env: Env = process.env): string =>
  precis || env.ALTAIR_DOSSIER_PARTAGE?.trim() || dossierTravail(undefined, env);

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
