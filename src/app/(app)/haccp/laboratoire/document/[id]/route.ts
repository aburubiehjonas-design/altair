import { routeSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { readLabDocument } from "@/lib/services/haccp/lab-sampling";
import { fileFailure } from "@/lib/http/file-failure";

/** Contrat du laboratoire ou rapport de passage (v0.252) : servi seulement aux personnes qui ont accès à l'établissement. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "haccp.view")) return new Response("Accès refusé", { status: 403 });
  try {
    const f = await readLabDocument(s.ctx, (await params).id);
    if (!f) return new Response("Document introuvable", { status: 404 });
    const name = (f.name ?? (f.mime === "application/pdf" ? "document.pdf" : "photo.jpg")).replace(/[^\w.\- ]+/g, "_");
    return new Response(new Uint8Array(f.bytes), {
      headers: {
        "Content-Type": f.mime,
        "Cache-Control": "private, max-age=600",
        "X-Content-Type-Options": "nosniff",
        "Content-Disposition": `inline; filename="${name}"`,
        "Content-Security-Policy": "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox",
      },
    });
  } catch (e) {
    return fileFailure(e, "haccp/laboratoire/document", "Document introuvable");
  }
}
