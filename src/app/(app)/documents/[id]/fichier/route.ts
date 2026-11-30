import { currentSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { DocError, readDocumentFile } from "@/lib/services/business-docs";

/**
 * Fichier d'un document (en cours, ou remplacé avec ?v=<version>). Session, permission, organisation, établissement et
 * sensibilité sont vérifiés par le service ; un téléchargement confidentiel ou restreint est inscrit au journal (ADR-096).
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await currentSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx.role, "documents.view")) return new Response("Accès refusé", { status: 403 });
  const { id } = await params;
  try {
    const url = new URL(req.url);
    const dl = url.searchParams.get("dl") === "1";
    const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
    const f = await readDocumentFile(s.ctx, id, { versionId: url.searchParams.get("v"), disposition: dl ? "attachment" : "inline", ip });
    return new Response(new Uint8Array(f.data), { headers: { "Content-Type": f.mime, "Content-Disposition": `${dl ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(f.fileName)}`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
  } catch (e) {
    if (e instanceof DocError) return new Response("Fichier introuvable", { status: 404 });
    throw e;
  }
}
