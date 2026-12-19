import { routeSession } from "@/lib/auth/session";
import { logGeneratedDownload } from "@/lib/services/core/file-downloads";
import { requestIp } from "@/lib/web/request-ip";
import { hasPermission, PermissionDeniedError } from "@/lib/auth/permissions";
import { HaccpError } from "@/lib/haccp/errors";
import { pmsVersionPdf } from "@/lib/services/haccp/haccp-pms";

const text = (body: string, status: number) =>
  new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

/** HX-05 (v0.612) : une version validée du plan, telle qu'elle était le jour de la validation (copie figée). */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return text("Non authentifié", 401);
  if (!hasPermission(s.ctx, "haccp.view")) return text("Accès refusé", 403);
  const id = new URL(req.url).searchParams.get("v") ?? "";
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))
    return text("Version invalide.", 400);
  try {
    const d = await pmsVersionPdf(s.ctx, id);
    const fileName = `plan-maitrise-sanitaire-version-${d.version}.pdf`;
    await logGeneratedDownload(s.ctx, {
      permission: "haccp.view",
      source: "generated_report",
      fileName,
      disposition: "attachment",
      bytes: new Uint8Array(d.bytes),
      ip: requestIp(req),
    });
    return new Response(new Uint8Array(d.bytes), {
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
