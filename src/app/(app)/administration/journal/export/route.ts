import { routeSession } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { exportAuditLogCsv, parseAuditFilters } from "@/lib/services/compliance/audit-journal";
import { logGeneratedDownload } from "@/lib/services/core/file-downloads";
import { requestIp } from "@/lib/web/request-ip";

/** Export CSV du journal d'audit filtré (TRA-003). Inscrit au journal des fichiers générés (et à l'audit : « restreint ») avant remise. */
export async function GET(req: Request) {
  const s = await routeSession({ arret: true });
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  try {
    const f = parseAuditFilters(Object.fromEntries(new URL(req.url).searchParams));
    const { fileName, body, truncated } = await exportAuditLogCsv(s.ctx, f);
    // Mis en octets une seule fois (10 Mo pour un an de journal) : pour l'empreinte et pour la réponse.
    const bytes = Buffer.from(body, "utf8");
    await logGeneratedDownload(s.ctx, {
      permission: "audit.view",
      source: "data_export",
      fileName,
      disposition: "attachment",
      sensitivity: "restreint",
      bytes,
      ip: requestIp(req),
    });
    return new Response(bytes, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${fileName}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "X-Altair-Export-Tronque": truncated ? "1" : "0",
      },
    });
  } catch (e) {
    if (e instanceof PermissionDeniedError) return new Response("Accès refusé", { status: 403 });
    throw e;
  }
}
