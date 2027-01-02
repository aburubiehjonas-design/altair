import { CACHE_HORS_LIGNE } from "@/lib/pwa/garder-page";
import { readStored, writeStored } from "@/lib/react/use-stored";

/** À qui sont les copies gardées sur ce téléphone (« compte:société »). */
export const CLE_COPIES = "altair.planning.copies-de";

/**
 * Téléphone partagé (tour 257). Les copies du planning ne s'effaçaient qu'à la page de connexion. Or un lien d'invitation,
 * ou le passage à une autre société, ouvre un autre planning sans y passer : sans réseau, le collègue lisait encore la
 * semaine de la personne d'avant. Rend vrai quand les copies d'un autre viennent d'être effacées.
 * `proprietaire` null : l'équipe ALTAIR aide la personne depuis son propre ordinateur, rien ne doit y rester.
 */
export async function copiesDuCompte(proprietaire: string | null): Promise<boolean> {
  if (!("caches" in window)) return false;
  const avant = readStored(CLE_COPIES);
  if (proprietaire !== null && avant !== proprietaire) writeStored(CLE_COPIES, proprietaire);
  // Première fois depuis cette version : rien ne dit que la copie est à un autre, elle reste.
  if (proprietaire !== null && (avant === null || avant === proprietaire)) return false;
  await caches.delete(CACHE_HORS_LIGNE).catch(() => false);
  return true;
}
