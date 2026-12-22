import { routeSession } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { jobSheetPdf } from "@/lib/services/administratif/administratif-postes";
import { DomainError } from "@/lib/errors";

const text = (body: string, status: number) =>
  new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

/** Fiche de poste en PDF (v0.801) ; ?dl=1 pour la télécharger. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await routeSession();
  if (!s?.ctx) return text("Non authentifié", 401);
  try {
    const f = await jobSheetPdf(s.ctx, (await params).id);
    const disposition = new URL(req.url).searchParams.get("dl") === "1" ? "attachment" : "inline";
    return new Response(new Uint8Array(f.bytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `${disposition}; filename="${f.fileName}"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (e) {
    if (e instanceof PermissionDeniedError) return text("Accès refusé", 403);
    if (e instanceof DomainError) return text(e.message, 404);
    throw e;
  }
}
