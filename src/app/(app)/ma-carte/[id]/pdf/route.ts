import { routeSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { cardFileName } from "@/lib/carte/rules";
import { MenuCardError, exportMenuCardPdf } from "@/lib/services/menu-cards";

/** PDF d'une version de la carte : le PDF d'origine avec les textes modifiés réécrits. Téléchargement seulement. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "marketing.view")) return new Response("Accès refusé", { status: 403 });
  try {
    const { bytes, card } = await exportMenuCardPdf(s.ctx, (await params).id);
    return new Response(new Uint8Array(bytes), { headers: {
      "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${cardFileName(card.title)}"`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
    } });
  } catch (e) {
    if (e instanceof MenuCardError) return new Response("Carte introuvable", { status: 404 });
    throw e;
  }
}
