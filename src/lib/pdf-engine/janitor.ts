/**
 * ALTAÏR PDF (v0.681) : nettoyage automatique toutes les 5 minutes, dans le conteneur web lui-même (les fichiers sont dans
 * son /tmp en mémoire, que le conteneur « worker » ne voit pas). Efface les fichiers produits de plus de 30 minutes et
 * les dépôts et dossiers de travail abandonnés de plus d'une heure, même si personne n'utilise l'outil entre-temps. Serveur seulement.
 */
import { sweepUploads } from "@/lib/fichiers/upload-staging";
import { sweepWorkDirs } from "./exec";
import { sweepJobs } from "./jobs";
import { sweepResults } from "./results";

export const JANITOR_EVERY_MS = 5 * 60 * 1000;

/** Un passage de nettoyage ; une erreur n'arrête jamais les passages suivants. */
export async function janitorPass(now = Date.now()): Promise<void> {
  await Promise.allSettled([sweepResults(now), sweepUploads(now), sweepJobs(now), sweepWorkDirs(now)]);
}

const g = globalThis as { __altairPdfJanitor?: ReturnType<typeof setInterval> };

/** Démarre le nettoyage une seule fois par processus (appelé par `instrumentation.ts`). */
export function startPdfJanitor(): void {
  if (g.__altairPdfJanitor) return;
  g.__altairPdfJanitor = setInterval(() => void janitorPass(), JANITOR_EVERY_MS);
  g.__altairPdfJanitor.unref?.();
}
