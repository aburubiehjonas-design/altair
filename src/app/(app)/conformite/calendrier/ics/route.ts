import { currentSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { deadlinesToIcs } from "@/lib/admin/calendar";
import { adminCalendar } from "@/lib/services/admin-calendar";
import { todayParis } from "@/lib/web/scope";

/** Échéances des 12 prochains mois en fichier .ics (à importer dans Google Agenda, Outlook ou le téléphone). */
export async function GET() {
  const s = await currentSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "compliance.view")) return new Response("Accès refusé", { status: 403 });
  const cal = await adminCalendar(s.ctx, todayParis(), 12);
  return new Response(deadlinesToIcs(cal.deadlines, new Date()), {
    headers: { "Content-Type": "text/calendar; charset=utf-8", "Content-Disposition": 'attachment; filename="altair-echeances.ics"', "Cache-Control": "private, no-store" },
  });
}
