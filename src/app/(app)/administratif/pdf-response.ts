import { routeSession } from "@/lib/auth/session";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { DomainError } from "@/lib/errors";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text = (body: string, status: number) =>
  new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

/** PDF d'un établissement (?e=…) : session, identifiant et erreurs métier traités une seule fois. */
export async function pdfResponse(
  req: Request,
  fileName: string,
  make: (ctx: AccessContext, establishmentId: string, query: URLSearchParams) => Promise<Uint8Array>,
) {
  const s = await routeSession();
  if (!s?.ctx) return text("Non authentifié", 401);
  const query = new URL(req.url).searchParams;
  const e = query.get("e") ?? "";
  if (!UUID.test(e)) return text("Établissement invalide.", 400);
  try {
    return new Response(new Uint8Array(await make(s.ctx, e, query)), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="${fileName}"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    if (error instanceof PermissionDeniedError) return text("Accès refusé", 403);
    if (error instanceof DomainError) return text(error.message, 404);
    throw error;
  }
}
