/**
 * Oubli d'un cache dans TOUTES les copies de l'application (audit 360° du 23/12/2026, C12-004).
 *
 * Chaque copie du serveur a ses propres caches en mémoire. Vider celui de la copie qui vient d'écrire laisse l'ancienne
 * valeur dans l'autre : un fournisseur créé dans Pennylane restait absent de la liste une fois sur deux pendant dix
 * minutes. `oublierPartout` vide ici puis prévient les autres copies, sur ce serveur et sur les autres (relais-serveurs.ts).
 */
import { ecouterCopies, prevenirCopies } from "./relais-serveurs";

type Oubli = (cle: string | null) => void;
type Etat = { abonnes: Map<string, Set<Oubli>>; ecoute: boolean };
// Partagé par les copies de ce module que Next.js compile dans des paquets différents (même raison que db/tenant.ts).
const CLE = Symbol.for("altair.oubli");
const etat: Etat = ((globalThis as unknown as Record<symbol, Etat | undefined>)[CLE] ??= {
  abonnes: new Map<string, Set<Oubli>>(),
  ecoute: false,
});

function oublierIci(cache: string, cle: string | null) {
  for (const f of etat.abonnes.get(cache) ?? []) f(cle);
}

/** Message d'une autre copie, relayé par le processus parent. Faux si ce n'en est pas un. */
export function recevoirOubli(m: unknown): boolean {
  const o = (m as { altairOubli?: { cache?: unknown; cle?: unknown } } | null)?.altairOubli;
  if (!o || typeof o.cache !== "string") return false;
  oublierIci(o.cache, typeof o.cle === "string" ? o.cle : null);
  return true;
}

/** Déclare un cache : `oubli` retire une clé, ou tout si la clé est nulle. À appeler au chargement du module du cache. */
export function cacheOubliable(cache: string, oubli: Oubli): void {
  const s = etat.abonnes.get(cache) ?? new Set<Oubli>();
  s.add(oubli);
  etat.abonnes.set(cache, s);
  if (etat.ecoute) return;
  etat.ecoute = true;
  ecouterCopies("oubli", {
    message: recevoirOubli,
    rattrapage: () => {
      for (const nom of etat.abonnes.keys()) oublierIci(nom, null);
    },
  });
}

/** Oublie une clé (ou tout le cache) dans cette copie et dans les autres. */
export function oublierPartout(cache: string, cle: string | null = null): void {
  oublierIci(cache, cle);
  prevenirCopies({ altairOubli: { cache, cle } });
}
