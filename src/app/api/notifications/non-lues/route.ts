import { currentSession } from "@/lib/auth/session";
import { unreadNotificationCount } from "@/lib/services/core/feedback";

/** Nombre de MES notifications non lues (audit 360°, chantier 16) : la cloche se met à jour sans recharger la page. */
export async function GET() {
  const s = await currentSession();
  const n = s?.ctx && !s.tablet ? await unreadNotificationCount(s.ctx) : null;
  return Response.json({ n }, { headers: { "Cache-Control": "no-store" } });
}
