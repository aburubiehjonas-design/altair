import { routeSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { kitPhotoForPreview } from "@/lib/services/influencers";

/** Photo du kit presse pour l'aperçu (personne connectée). */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "marketing.view")) return new Response("Accès refusé", { status: 403 });
  const q = new URL(req.url).searchParams;
  const m = await kitPhotoForPreview(s.ctx, q.get("establishmentId") ?? "", q.get("id") ?? "").catch(() => null);
  if (!m) return new Response("Introuvable", { status: 404 });
  return new Response(new Uint8Array(m.data), { headers: { "Content-Type": m.mime, "Cache-Control": "private, max-age=300", "X-Content-Type-Options": "nosniff" } });
}
