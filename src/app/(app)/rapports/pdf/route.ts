import { routeSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { ReportError, customizeReport, managementReport, reportPdf } from "@/lib/services/steering/reports";
import { getOrganization } from "@/lib/services/account/structure";
import { reportQuery, spOf } from "../query";
import { logGeneratedDownload } from "@/lib/services/core/file-downloads";
import { requestIp } from "@/lib/web/request-ip";

export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "dashboard.view")) return new Response("Accès refusé", { status: 403 });
  const q = await reportQuery(s.ctx, spOf(req.url));
  try {
    const full = await managementReport(s.ctx, q.scope.selection, q.period, q.today);
    const r =
      q.custom.indicators || q.custom.audience ? customizeReport(full, q.custom.indicators, q.custom.audience) : full;
    const bytes = await reportPdf(r, (await getOrganization(s.ctx))?.name ?? "ALTAIR");
    const dl = new URL(req.url).searchParams.get("dl") === "1";
    const fileName = `altair-rapport-${q.period.from}-${q.period.to}.pdf`;
    // Journal des fichiers générés (ADR-110) : inscrit avant de remettre le fichier ; un échec d'inscription = erreur 500.
    await logGeneratedDownload(s.ctx, {
      permission: "dashboard.view",
      source: "generated_report",
      fileName,
      disposition: dl ? "attachment" : "inline",
      bytes,
      ip: requestIp(req),
    });
    return new Response(Buffer.from(bytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `${dl ? "attachment" : "inline"}; filename="${fileName}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (e) {
    if (e instanceof ReportError) return new Response(e.message, { status: 404 });
    throw e;
  }
}
