import { routeSession } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { EXPORTS, ReportError, exportCsv, exportXlsx } from "@/lib/services/steering/reports";
import { logGeneratedDownload } from "@/lib/services/core/file-downloads";
import { requestIp } from "@/lib/web/request-ip";
import { reportQuery, spOf } from "../../query";

/** Permission de l'export (déjà vérifiée par le service ; garde-fou du journal). */
const permissionOf = (code: string) => EXPORTS.find((e) => e.code === code)!.permission;

export async function GET(req: Request, { params }: { params: Promise<{ code: string }> }) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  const { code } = await params;
  const q = await reportQuery(s.ctx, spOf(req.url));
  try {
    const xlsx = new URL(req.url).searchParams.get("format") === "xlsx";
    const headers = {
      "Content-Disposition": "",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    };
    if (xlsx) {
      const { fileName, body } = await exportXlsx(s.ctx, code, q.scope.selection, q.period);
      await logGeneratedDownload(s.ctx, {
        permission: permissionOf(code),
        source: "data_export",
        fileName,
        disposition: "attachment",
        bytes: body,
        ip: requestIp(req),
      });
      return new Response(body as BodyInit, {
        headers: {
          ...headers,
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="${fileName}"`,
        },
      });
    }
    const { fileName, body } = await exportCsv(s.ctx, code, q.scope.selection, q.period);
    // Journal des fichiers générés (ADR-110) : inscrit avant de remettre le fichier.
    await logGeneratedDownload(s.ctx, {
      permission: permissionOf(code),
      source: "data_export",
      fileName,
      disposition: "attachment",
      bytes: body,
      ip: requestIp(req),
    });
    return new Response(body, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${fileName}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (e) {
    if (e instanceof PermissionDeniedError) return new Response("Accès refusé", { status: 403 });
    if (e instanceof ReportError) return new Response(e.message, { status: 404 });
    throw e;
  }
}
