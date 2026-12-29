import { extensionSure, nomSur } from "@/lib/files/nom-fichier";
import { routeSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { receivedPriceListFile } from "@/lib/services/purchasing/price-list-inbox-recues";

const SAFE_TYPES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
  "text/csv",
  "text/plain",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
]);

/** Pièce jointe d'une mercuriale reçue par e-mail (téléchargement, compte connecté seulement : filtre organisation). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "stock.view")) return new Response("Accès refusé", { status: 403 });
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("Introuvable", { status: 404 });
  const f = await receivedPriceListFile(s.ctx, id);
  if (!f) return new Response("Introuvable", { status: 404 });
  // Le type est annoncé par l'expéditeur : il ne sert que si le nom ne dit rien.
  const type = extensionSure(f.fileName) ? null : f.mime;
  const name = nomSur(f.fileName.slice(-120), type, "mercuriale").replace(/[^\w.\- ]+/g, "_");
  return new Response(Buffer.from(f.content), {
    headers: {
      // Type annoncé par l'expéditeur de l'e-mail : seuls les types de mercuriale connus passent, le reste en binaire.
      "content-type": SAFE_TYPES.has(f.mime.toLowerCase()) ? f.mime.toLowerCase() : "application/octet-stream",
      "content-disposition": `attachment; filename="${name}"`,
      "x-content-type-options": "nosniff",
      "cache-control": "private, no-store",
    },
  });
}
