/** Outils communs aux réponses d'IA.LTAIR sur les registres HACCP. */
import type { Bloc } from "@/lib/ialtair/reponse";
import { LIGNES_MAX, SITES_MAX, type Demande } from "@/lib/services/steering/ialtair-commun";

export const lus = (d: Demande) => d.sites.slice(0, SITES_MAX);
export const nonLus = (d: Demande) =>
  d.sites.length > SITES_MAX ? [`${SITES_MAX} établissements lus sur ${d.sites.length}.`] : [];
/** Au plus `LIGNES_MAX` lignes, et le nombre de celles qui ne sont pas montrées. */
export const lignesDe = (lignes: string[][], colonnes: string[], quoi: string): Pick<Bloc, "tableau"> =>
  lignes.length
    ? {
        tableau: {
          colonnes,
          lignes: lignes.slice(0, LIGNES_MAX),
          ...(lignes.length > LIGNES_MAX ? { reste: `${lignes.length - LIGNES_MAX} autres ${quoi}.` } : {}),
        },
      }
    : {};
