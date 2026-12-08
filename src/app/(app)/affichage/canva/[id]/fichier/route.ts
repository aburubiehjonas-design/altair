import { routeSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { CanvaError, canvaDesignFile } from "@/lib/services/canva";

/** Fichier rapporté de Canva (v0.279) : PDF ou image PNG de la première page. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Connexion requise", { status: 401 });
  if (!hasPermission(s.ctx, "marketing.view")) return new Response("Accès refusé", { status: 403 });
  const { id } = await params;
  const type = new URL(req.url).searchParams.get("type") === "png" ? "png" : "pdf";
  try {
    const f = await canvaDesignFile(s.ctx, id, type);
    if (!f) return new Response("Pas encore rapporté de Canva", { status: 404 });
    const name = `${f.title.replace(/[^\p{L}\p{N} _-]/gu, "").trim().slice(0, 80) || "affiche"}.${type}`;
    return new Response(new Uint8Array(f.bytes), { headers: {
      "Content-Type": type === "png" ? "image/png" : "application/pdf",
      "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(name)}`,
      "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
    } });
  } catch (e) {
    if (e instanceof CanvaError) return new Response("Introuvable", { status: 404 });
    throw e;
  }
}
