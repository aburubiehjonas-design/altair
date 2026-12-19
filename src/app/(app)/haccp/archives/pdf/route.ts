import { routeSession } from "@/lib/auth/session";
import { logGeneratedDownload } from "@/lib/services/core/file-downloads";
import { requestIp } from "@/lib/web/request-ip";
import { hasPermission, PermissionDeniedError } from "@/lib/auth/permissions";
import { HaccpError } from "@/lib/haccp/errors";
import { haccpArchivePdf } from "@/lib/services/haccp/haccp-archive";

const text = (body: string, status: number) =>
  new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

/** HX-22 (v0.612) : dossier HACCP figé d'un établissement supprimé (lecture seule). */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return text("Non authentifié", 401);
  if (!hasPermission(s.ctx, "haccp.view")) return text("Accès refusé", 403);
  const id = new URL(req.url).searchParams.get("id") ?? "";
  try {
    const a = await haccpArchivePdf(s.ctx, id);
    const fileName = `archive-haccp-${a.periodFrom}-${a.periodTo}.pdf`;
    await logGeneratedDownload(s.ctx, {
      permission: "haccp.view",
      source: "generated_report",
      fileName,
      disposition: "attachment",
      bytes: new Uint8Array(a.pdf),
      ip: requestIp(req),
    });
    return new Response(new Uint8Array(a.pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${fileName}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    if (error instanceof PermissionDeniedError) return text("Accès refusé", 403);
    if (error instanceof HaccpError) return text(error.message, 404);
    throw error;
  }
}
