import { routeSession } from "@/lib/auth/session";
import { logGeneratedDownload } from "@/lib/services/core/file-downloads";
import { requestIp } from "@/lib/web/request-ip";
import { hasPermission, PermissionDeniedError } from "@/lib/auth/permissions";
import { sealedHaccpPms } from "@/lib/services/haccp/haccp-seal";
import { publicOrigin } from "@/lib/http/public-origin";
import { todayParis } from "@/lib/web/scope";

const slug = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .toLowerCase();
const text = (body: string, status: number) =>
  new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

/** Plan de maîtrise sanitaire d'un établissement en PDF (v0.390), scellé par QR code depuis H-15. */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return text("Non authentifié", 401);
  if (!hasPermission(s.ctx, "haccp.view")) return text("Accès refusé", 403);
  const e = new URL(req.url).searchParams.get("e") ?? "";
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(e))
    return text("Établissement invalide.", 400);
  try {
    const d = await sealedHaccpPms(s.ctx, e, publicOrigin(req.headers));
    const fileName = `plan-maitrise-sanitaire-${slug(d.establishmentName)}-${todayParis()}.pdf`;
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
    throw error;
  }
}
