import { routeSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { MenuCardError, menuCardPageImage } from "@/lib/services/menu-cards";

/** Image d'une page de la carte d'origine (fond verrouillé de l'éditeur). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string; n: string }> }) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "marketing.view")) return new Response("Accès refusé", { status: 403 });
  const { id, n } = await params;
  const pageNo = Number(n);
  if (!Number.isInteger(pageNo) || pageNo < 1 || pageNo > 99) return new Response("Page invalide", { status: 400 });
  try {
    const png = await menuCardPageImage(s.ctx, id, pageNo);
    return new Response(new Uint8Array(png), { headers: { "Content-Type": "image/png", "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff" } });
  } catch (e) {
    if (e instanceof MenuCardError) return new Response("Page introuvable", { status: 404 });
    throw e;
  }
}
