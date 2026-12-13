import QRCode from "qrcode";
import { routeSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { getInfluencer, influencerQrUrl } from "@/lib/services/influencers";

/** QR code d'un influenceur en PNG (1024 px), à envoyer à l'influenceur ou à imprimer. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "marketing.view")) return new Response("Accès refusé", { status: 403 });
  const { id } = await params;
  const r = await getInfluencer(s.ctx, id).catch(() => null);
  if (!r) return new Response("Introuvable", { status: 404 });
  const png = await QRCode.toBuffer(influencerQrUrl(r.qrToken), { type: "png", width: 1024, margin: 2 });
  const name = `qr-${r.code.toLowerCase()}.png`;
  return new Response(new Uint8Array(png), { headers: {
    "Content-Type": "image/png", "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
  } });
}
