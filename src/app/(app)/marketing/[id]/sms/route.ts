import { routeSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { CampaignError, smsExport } from "@/lib/services/marketing/marketing";
import { todayParis } from "@/lib/web/scope";
import { logGeneratedDownload } from "@/lib/services/core/file-downloads";
import { requestIp } from "@/lib/web/request-ip";
import { csvTable } from "@/lib/web/csv";

/** Version SMS d'une campagne : numéros des clients d'accord SMS et message personnalisé (CSV). ALTAIR n'envoie rien. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "marketing.manage")) return new Response("Accès refusé", { status: 403 });
  const { id } = await params;
  let r;
  try {
    r = await smsExport(s.ctx, id, todayParis());
  } catch (e) {
    if (e instanceof CampaignError) return new Response(e.message, { status: 404 });
    throw e;
  }
  const body = csvTable(
    ["Téléphone", "Prénom", "Message"],
    r.rows.map((x) => [x.phone, x.firstName, x.message]),
  );
  const fileName = `altair-sms-${todayParis()}.csv`;
  // Journal des fichiers générés (TRA-005) : la liste contient des numéros de téléphone de clients.
  await logGeneratedDownload(s.ctx, {
    permission: "marketing.manage",
    source: "data_export",
    entityId: id,
    fileName,
    disposition: "attachment",
    bytes: body,
    ip: requestIp(req),
  });
  return new Response(body, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${fileName}"`,
      "Cache-Control": "no-store",
    },
  });
}
