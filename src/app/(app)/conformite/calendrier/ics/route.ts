import { routeSession } from "@/lib/auth/session";
import { logGeneratedDownload } from "@/lib/services/core/file-downloads";
import { requestIp } from "@/lib/web/request-ip";
import { hasPermission } from "@/lib/auth/permissions";
import { deadlinesToIcs } from "@/lib/admin/calendar";
import { adminCalendar } from "@/lib/services/finance/admin-calendar";
import { todayParis } from "@/lib/web/scope";

/** Échéances des 12 prochains mois en fichier .ics (à importer dans Google Agenda, Outlook ou le téléphone). */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "compliance.view")) return new Response("Accès refusé", { status: 403 });
  const cal = await adminCalendar(s.ctx, todayParis(), 12);
  const body = deadlinesToIcs(cal.deadlines, new Date());
  await logGeneratedDownload(s.ctx, {
    permission: "compliance.view",
    source: "data_export",
    fileName: "altair-echeances.ics",
    disposition: "attachment",
    bytes: body,
    ip: requestIp(req),
  });
  return new Response(body, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'attachment; filename="altair-echeances.ics"',
      "Cache-Control": "private, no-store",
    },
  });
}
