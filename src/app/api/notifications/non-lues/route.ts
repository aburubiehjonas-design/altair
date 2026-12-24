import { currentSession } from "@/lib/auth/session";
import { nothingToRead, unreadNotificationCount } from "@/lib/services/core/feedback";

/** Nombre de MES notifications non lues (audit 360°, chantier 16) : la cloche se met à jour sans recharger la page. */
export async function GET() {
  const s = await currentSession();
  const n = s?.ctx && !s.tablet ? await unreadNotificationCount(s.ctx) : null;
  // `vide` : plus rien à lire dans aucune société ; l'appareil peut effacer les alertes qu'il affiche encore.
  const vide = n === 0 && s?.ctx ? await nothingToRead(s.ctx.userId) : false;
  return Response.json({ n, vide }, { headers: { "Cache-Control": "no-store" } });
}
