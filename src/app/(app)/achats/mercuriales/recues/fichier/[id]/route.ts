import { routeSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { receivedPriceListFile } from "@/lib/services/purchasing/price-list-inbox";

/** Pièce jointe d'une mercuriale reçue par e-mail (téléchargement, compte connecté seulement : filtre organisation). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "stock.view")) return new Response("Accès refusé", { status: 403 });
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("Introuvable", { status: 404 });
  const f = await receivedPriceListFile(s.ctx, id);
  if (!f) return new Response("Introuvable", { status: 404 });
  const name = f.fileName.replace(/[^\w.\- ]+/g, "_").slice(0, 120) || "mercuriale";
  return new Response(Buffer.from(f.content), {
    headers: {
      "content-type": f.mime,
      "content-disposition": `attachment; filename="${name}"`,
      "x-content-type-options": "nosniff",
      "cache-control": "private, no-store",
    },
  });
}
