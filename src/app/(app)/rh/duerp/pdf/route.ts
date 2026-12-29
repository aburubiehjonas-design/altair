import { routeSession } from "@/lib/auth/session";
import { logGeneratedDownload } from "@/lib/services/core/file-downloads";
import { requestIp } from "@/lib/web/request-ip";
import { hasPermission, PermissionDeniedError } from "@/lib/auth/permissions";
import { duerpPdf, getDuerpVersion } from "@/lib/services/compliance/compliance-duerp-versions";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text = (body: string, status: number) =>
  new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

/** PDF d'une version publiée du DUERP (?e=<établissement>&v=<numéro>, dernière version si v est absent). */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return text("Non authentifié", 401);
  if (!hasPermission(s.ctx, "compliance.view")) return text("Accès refusé", 403);
  const sp = new URL(req.url).searchParams;
  const e = sp.get("e") ?? "",
    v = sp.get("v");
  if (!UUID.test(e)) return text("Établissement invalide.", 400);
  if (v && !/^\d{1,6}$/.test(v)) return text("Version invalide.", 400);
  try {
    const row = await getDuerpVersion(s.ctx, e, v ? Number(v) : "latest");
    if (!row) return text("Aucune version publiée.", 404);
    const bytes = await duerpPdf(row);
    await logGeneratedDownload(s.ctx, {
      permission: "compliance.view",
      source: "generated_report",
      fileName: `duerp-v${row.versionNo}.pdf`,
      disposition: "attachment",
      bytes: new Uint8Array(bytes),
      ip: requestIp(req),
    });
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="duerp-v${row.versionNo}.pdf"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    if (error instanceof PermissionDeniedError) return text("Accès refusé", 403);
    throw error;
  }
}
