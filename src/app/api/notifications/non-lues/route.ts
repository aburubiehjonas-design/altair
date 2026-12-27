import { currentSession } from "@/lib/auth/session";
import { doneOnDevice, nothingToRead, unreadNotificationCount } from "@/lib/services/core/feedback";

/** Nombre de MES notifications non lues (audit 360°, chantier 16) : la cloche se met à jour sans recharger la page. */
export async function GET(req: Request) {
  const s = await currentSession();
  const n = s?.ctx && !s.tablet ? await unreadNotificationCount(s.ctx) : null;
  // `vide` : plus rien à lire dans aucune société ; l'appareil peut effacer les alertes qu'il affiche encore.
  const vide = n === 0 && s?.ctx ? await nothingToRead(s.ctx.userId) : false;
  // `finies` : parmi celles que l'appareil dit afficher, les alertes déjà lues, réglées ou supprimées (C16-258).
  const shown = new URL(req.url).searchParams.getAll("affichee");
  const finies =
    shown.length && !vide && s?.ctx && !s.tablet && !s.assistance ? await doneOnDevice(s.ctx.userId, shown) : [];
  return Response.json({ n, vide, finies }, { headers: { "Cache-Control": "no-store" } });
}
