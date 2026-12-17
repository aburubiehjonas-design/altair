import { routeSession } from "@/lib/auth/session";
import { PermissionDeniedError, hasPermission } from "@/lib/auth/permissions";
import { logGeneratedDownload } from "@/lib/services/core/file-downloads";
import { exportSupplierPackage } from "@/lib/services/purchasing/supplier-package";
import { requestIp } from "@/lib/web/request-ip";
import { todayParis } from "@/lib/web/scope";

/**
 * « Exporter mes fournisseurs » (v0.517) : paquet .zip à importer dans un autre établissement (fiches, planning, franco, frais,
 * logos, catégories et leurs images, produits et prix ; jamais les numéros client). Seuls les fournisseurs du compte connecté.
 */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "purchases.manage")) return new Response("Accès refusé", { status: 403 });
  try {
    const { bytes } = await exportSupplierPackage(s.ctx);
    const fileName = `altair-fournisseurs-${todayParis()}.zip`;
    await logGeneratedDownload(s.ctx, {
      permission: "purchases.manage",
      source: "data_export",
      fileName,
      disposition: "attachment",
      bytes,
      ip: requestIp(req),
    });
    return new Response(Buffer.from(bytes), {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${fileName}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (e) {
    if (e instanceof PermissionDeniedError) return new Response("Accès refusé", { status: 403 });
    throw e;
  }
}
