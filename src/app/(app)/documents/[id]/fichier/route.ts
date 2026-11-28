import { currentSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { DocError, readDocumentFile } from "@/lib/services/business-docs";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await currentSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx.role, "documents.view")) return new Response("Accès refusé", { status: 403 });
  const { id } = await params;
  try {
    const f = await readDocumentFile(s.ctx, id);
    const dl = new URL(req.url).searchParams.get("dl") === "1";
    return new Response(new Uint8Array(f.data), { headers: { "Content-Type": f.mime, "Content-Disposition": `${dl ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(f.fileName)}`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
  } catch (e) {
    if (e instanceof DocError) return new Response("Fichier introuvable", { status: 404 });
    throw e;
  }
}
