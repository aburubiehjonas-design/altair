import { signupAvailability } from "@/lib/services/account/signup";

const TTL_MS = 20_000;
let cached: { at: number; open: boolean } | null = null;

/**
 * « Les inscriptions sont-elles ouvertes ? » pour le site public (v0.325). La mise en page et la page le demandaient
 * chacune à la base à chaque affichage ; la réponse est gardée 20 secondes en mémoire. Le formulaire d'inscription,
 * lui, vérifie toujours en direct : ce cache ne décide que du libellé des boutons du site.
 */
export async function siteSignupOpen(now: number = Date.now()): Promise<boolean> {
  if (cached && now - cached.at < TTL_MS) return cached.open;
  const open = (await signupAvailability()).open;
  cached = { at: now, open };
  return open;
}
