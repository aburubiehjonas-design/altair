import { cookies } from "next/headers";

/** Message d'un refus (charge d'un mois clôturé, fiche supprimée par un collègue…), affiché une fois puis effacé. */
export const REFUSAL_COOKIE = "altair_refus";

/**
 * Garde le message d'un refus pour l'écran. Le bouton simple n'a pas d'endroit où l'afficher : `RefusalNotice` (mise en
 * page) le montre en bas de l'écran. Poser ce témoin recharge aussi la page : une fiche supprimée ailleurs disparaît.
 */
export async function noteRefusal(message: string): Promise<void> {
  try {
    (await cookies()).set(REFUSAL_COOKIE, `${Date.now().toString(36)}.${message.slice(0, 300)}`, {
      path: "/",
      maxAge: 30,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
    });
  } catch {
    /* hors d'une requête (test, tâche de fond) : le journal suffit */
  }
}
