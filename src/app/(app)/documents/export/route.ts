import { routeSession } from "@/lib/auth/session";
import { hasPermission, PermissionDeniedError } from "@/lib/auth/permissions";
import { DocError, exportVault } from "@/lib/services/finance/business-docs";
import { zipStream } from "@/lib/files/zip";
import { todayParis } from "@/lib/web/scope";
import { requestIp } from "@/lib/web/request-ip";

/**
 * Export ZIP du coffre documentaire (documents.manage) : seulement les documents que l'appelant peut consulter (organisation,
 * établissements, sensibilité). ?e=<établissement|all>, archives=1, versions=1. Produit en flux ; audité et tracé (ADR-097).
 */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "documents.manage")) return new Response("Accès refusé", { status: 403 });
  const sp = new URL(req.url).searchParams;
  const selection = sp.get("e") && sp.get("e") !== "all" ? sp.get("e")! : "all";
  const ip = requestIp(req);
  try {
    const { entries } = await exportVault(s.ctx, {
      selection,
      includeArchived: sp.get("archives") === "1",
      includeVersions: sp.get("versions") === "1",
      ip,
    });
    return new Response(zipStream(entries), {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="altair-documents-${todayParis()}.zip"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (e) {
    if (e instanceof DocError)
      return new Response(e.message, { status: 413, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    if (e instanceof PermissionDeniedError) return new Response("Accès refusé", { status: 403 });
    throw e;
  }
}
