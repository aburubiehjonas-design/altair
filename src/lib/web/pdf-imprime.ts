import { type AccessContext, PermissionDeniedError, type Permission, hasPermission } from "@/lib/auth/permissions";
import { routeSession } from "@/lib/auth/session";
import { DomainError } from "@/lib/errors";
import { contentDisposition } from "@/lib/purchasing/order-pdf-link";
import { logGeneratedDownload } from "@/lib/services/core/file-downloads";
import { requestIp } from "@/lib/web/request-ip";

const text = (body: string, status: number) =>
  new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

/** Réponse d'une route « …/pdf » : session, droit, journal des fichiers remis, puis le document. `null` : introuvable. */
export async function pdfResponse(
  req: Request,
  permission: Permission,
  make: (ctx: AccessContext, org: string) => Promise<{ bytes: Uint8Array; fileName: string } | null>,
): Promise<Response> {
  const s = await routeSession();
  if (!s?.ctx) return text("Non authentifié", 401);
  if (!hasPermission(s.ctx, permission)) return text("Accès refusé", 403);
  try {
    const f = await make(s.ctx, s.org?.name ?? "ALTAIR");
    if (!f) return text("Document introuvable", 404);
    await logGeneratedDownload(s.ctx, {
      permission,
      source: "generated_report",
      fileName: f.fileName,
      disposition: "inline",
      bytes: f.bytes,
      ip: requestIp(req),
    });
    return new Response(Buffer.from(f.bytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": contentDisposition("inline", f.fileName),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (e) {
    if (e instanceof PermissionDeniedError) return text("Accès refusé à cet établissement", 403);
    if (e instanceof DomainError) return text(e.message, 404);
    throw e;
  }
}

export const isId = (id: string) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id);
