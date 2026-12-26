import { countRealAccounts } from "@/lib/services/billing/offer";
import { placesLeft } from "@/lib/billing/pricing";
import { logged } from "@/lib/fallback";

const TTL_MS = 20_000;
let cached: { at: number; places: number } | null = null;

/**
 * Places restantes de l'offre de lancement pour le site public : dix moins le nombre réel de comptes, gardé 20 secondes
 * en mémoire. Si la base ne répond pas, `null` : le site montre l'offre sans nombre plutôt qu'un nombre inventé.
 * L'attribution, elle, recompte toujours en direct au moment de la confirmation de l'adresse.
 */
export async function siteLaunchPlaces(now: number = Date.now()): Promise<number | null> {
  if (cached && now - cached.at < TTL_MS) return cached.places;
  const accounts = await countRealAccounts().catch(logged("places de lancement", null));
  if (accounts === null) return null;
  cached = { at: now, places: placesLeft(accounts) };
  return cached.places;
}
