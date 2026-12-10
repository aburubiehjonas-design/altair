import { routeSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { MenuCardError, menuCardFont } from "@/lib/services/menu-cards";

/** Police d'origine de la carte (extraite du PDF déposé), pour un aperçu fidèle dans l'éditeur (v0.311). */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "marketing.view")) return new Response("Accès refusé", { status: 403 });
  const ref = new URL(req.url).searchParams.get("ref") ?? "";
  if (!/^[\x21-\x7e]{1,120}$/.test(ref)) return new Response("Police invalide", { status: 400 });
  try {
    const bytes = await menuCardFont(s.ctx, (await params).id, ref);
    return new Response(new Uint8Array(bytes), { headers: { "Content-Type": "font/ttf", "Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff" } });
  } catch (e) {
    if (e instanceof MenuCardError) return new Response("Police introuvable", { status: 404 });
    throw e;
  }
}
