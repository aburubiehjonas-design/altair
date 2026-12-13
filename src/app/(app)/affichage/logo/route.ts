import { routeSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { posterLogo } from "@/lib/services/posters";

/** Logo du restaurant posé sur les affiches (v0.378) : celui de la charte (v0.405), sinon celui de la carte d'avis. `?e=` : l'établissement. */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "marketing.view")) return new Response("Accès refusé", { status: 403 });
  try {
    const logo = await posterLogo(s.ctx, new URL(req.url).searchParams.get("e") ?? "");
    if (!logo) return new Response("Logo introuvable", { status: 404 });
    return new Response(new Uint8Array(logo.data), { headers: { "Content-Type": logo.mime, "Cache-Control": "private, no-cache", "X-Content-Type-Options": "nosniff", "Content-Disposition": "inline" } });
  } catch { return new Response("Logo introuvable", { status: 404 }); }
}
