/**
 * Envoi d'une vidéo gardé hors de l'écran (appli MARKETING, tour 17) : jusqu'à 100 Mo partent en plusieurs minutes sur un
 * téléphone. Toucher un autre onglet arrêtait tout, et une vidéo déjà envoyée était à renvoyer au retour. L'envoi continue,
 * et l'écran retrouve sa progression ou la vidéo prête, par établissement, tant que l'appli reste ouverte.
 */
export type RepriseVideo = { file: File; id: string; parts: number; partBytes: number; from: number };
export type EtatVideo =
  | { s: "idle" }
  | { s: "sending"; pct: number }
  | { s: "ready"; id: string; name: string; seconds: number | null; advice?: string | null }
  /** `reprise` : coupure en route, l'envoi repart du morceau qui manque au lieu de recommencer 100 Mo (tour 47). */
  | { s: "error"; message: string; reprise?: RepriseVideo };

const REPOS: EtatVideo = { s: "idle" };
const etats = new Map<string, EtatVideo>();
const ecoutes = new Set<() => void>();

export const etatVideo = (etablissement: string): EtatVideo => etats.get(etablissement) ?? REPOS;
export const etatVideoServeur = (): EtatVideo => REPOS;

export function ecouterVideo(f: () => void): () => void {
  ecoutes.add(f);
  return () => ecoutes.delete(f);
}

export function noterVideo(etablissement: string, etat: EtatVideo): void {
  if (etat.s === "idle") etats.delete(etablissement);
  else etats.set(etablissement, etat);
  for (const f of ecoutes) f();
}

/** L'écran se ferme : une vidéo déjà programmée ou un message d'erreur lu ne reviennent pas ; un envoi à reprendre reste. */
export function quitterVideo(etablissement: string, programmee: string | null): void {
  const e = etatVideo(etablissement);
  if ((e.s === "error" && !e.reprise) || (e.s === "ready" && e.id === programmee)) noterVideo(etablissement, REPOS);
}
