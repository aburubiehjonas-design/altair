import { routeSession } from "@/lib/auth/session";
import { hasPermission, PermissionDeniedError } from "@/lib/auth/permissions";
import { ReportError, closingReport, closingReportPdf } from "@/lib/services/finance/closing-report";
import { getOrganization } from "@/lib/services/account/structure";
import { closingQuery, spOf } from "../query";
import { logGeneratedDownload } from "@/lib/services/core/file-downloads";
import { requestIp } from "@/lib/web/request-ip";

export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "dashboard.view")) return new Response("Accès refusé", { status: 403 });
  const q = await closingQuery(s.ctx, spOf(req.url));
  if (!q.establishmentId) return new Response("Aucun établissement accessible.", { status: 404 });
  try {
    const r = await closingReport(s.ctx, q.establishmentId, q.day);
    const bytes = await closingReportPdf(r, (await getOrganization(s.ctx))?.name ?? "ALTAIR");
    const dl = new URL(req.url).searchParams.get("dl") === "1";
    const fileName = `altair-fermeture-${q.day}.pdf`;
    // Journal des fichiers générés (ADR-110) : inscrit avant de remettre le fichier.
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
    if (e instanceof PermissionDeniedError) return new Response("Accès refusé", { status: 403 });
    throw e;
  }
}
