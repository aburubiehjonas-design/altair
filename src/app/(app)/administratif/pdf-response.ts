import { routeSession } from "@/lib/auth/session";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { DomainError } from "@/lib/errors";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text = (body: string, status: number) =>
  new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

/** `at` : mois ou jour du document, ajouté au nom du fichier : deux bilans rangés côte à côte portaient le même nom (C05-139). */
type DatedPdf = { bytes: Uint8Array; at: string };

/** PDF d'un établissement (?e=…) : session, identifiant et erreurs métier traités une seule fois. */
export async function pdfResponse(
  req: Request,
  fileName: string,
  make: (ctx: AccessContext, establishmentId: string, query: URLSearchParams) => Promise<Uint8Array | DatedPdf>,
) {
  const s = await routeSession();
  if (!s?.ctx) return text("Non authentifié", 401);
  const query = new URL(req.url).searchParams;
  const e = query.get("e") ?? "";
  if (!UUID.test(e)) return text("Établissement invalide.", 400);
  try {
    const made = await make(s.ctx, e, query);
    const { bytes, at } = made instanceof Uint8Array ? { bytes: made, at: null } : made;
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="${at ? fileName.replace(/\.pdf$/, `-${at}.pdf`) : fileName}"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    if (error instanceof PermissionDeniedError) return text("Accès refusé", 403);
    if (error instanceof DomainError) return text(error.message, 404);
    throw error;
  }
}
