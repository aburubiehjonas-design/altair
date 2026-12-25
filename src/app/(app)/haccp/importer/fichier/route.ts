import { nomSur } from "@/lib/files/nom-fichier";
import { routeSession } from "@/lib/auth/session";
import { logGeneratedDownload } from "@/lib/services/core/file-downloads";
import { requestIp } from "@/lib/web/request-ip";
import { hasPermission, PermissionDeniedError } from "@/lib/auth/permissions";
import { HaccpError } from "@/lib/haccp/errors";
import { haccpImportFile } from "@/lib/services/haccp/haccp-import";

const text = (body: string, status: number) =>
  new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

/** Fichier d'origine d'un import HACCP, tel qu'il a été déposé (toujours téléchargé, jamais ouvert dans la page). */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return text("Non authentifié", 401);
  if (!hasPermission(s.ctx, "haccp.view")) return text("Accès refusé", 403);
  try {
    const f = await haccpImportFile(s.ctx, new URL(req.url).searchParams.get("id") ?? "");
    const bytes = new Uint8Array(f.file);
    await logGeneratedDownload(s.ctx, {
      permission: "haccp.view",
      source: "generated_report",
      fileName: f.fileName,
      disposition: "attachment",
      bytes,
      ip: requestIp(req),
    });
    const name = nomSur(f.fileName, f.mime);
    const ascii = name.replace(/[^\w. -]/g, "_");
    return new Response(bytes, {
      headers: {
        "Content-Type": f.mime,
        "Content-Disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    if (error instanceof PermissionDeniedError) return text("Accès refusé", 403);
    if (error instanceof HaccpError) return text(error.message, 404);
    throw error;
  }
}
