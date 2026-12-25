import { signupAvailability } from "@/lib/services/account/signup";
import { lireOuSecours } from "@/lib/site/sans-base";

const TTL_MS = 20_000;
let cached: { at: number; open: boolean } | null = null;

/**
 * « Les inscriptions sont-elles ouvertes ? » pour le site public (v0.325). La mise en page et la page le demandaient
 * chacune à la base à chaque affichage ; la réponse est gardée 20 secondes en mémoire. Le formulaire d'inscription,
 * lui, vérifie toujours en direct : ce cache ne décide que du libellé des boutons du site. Base muette : la dernière
 * réponse connue sert encore, sinon « ouvertes » (l'état normal), pour que le site entier ne tombe pas avec elle.
 */
export async function siteSignupOpen(now: number = Date.now()): Promise<boolean> {
  if (cached && now - cached.at < TTL_MS) return cached.open;
  const open = await lireOuSecours(
    "inscription ouverte",
    async () => (await signupAvailability()).open,
    cached?.open ?? true,
  );
  cached = { at: now, open };
  return open;
}

/** Vide le cache (tests). */
export function resetSiteSignupCache() {
  cached = null;
}
