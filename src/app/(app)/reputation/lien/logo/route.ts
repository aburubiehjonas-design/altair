import { routeSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { readCardLogo } from "@/lib/services/marketing/review-card";
import { fileFailure } from "@/lib/http/file-failure";

/** Logo de la carte d'avis (le sien, sinon celui de la charte Studio) pour l'aperçu. */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "reviews.view")) return new Response("Accès refusé", { status: 403 });
  const id = new URL(req.url).searchParams.get("establishmentId") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("Logo introuvable", { status: 404 });
  let logo: Awaited<ReturnType<typeof readCardLogo>>;
  try {
    logo = await readCardLogo(s.ctx, id);
  } catch (e) {
    return fileFailure(e, "lien/logo", "Logo introuvable");
  }
  if (!logo) return new Response("Logo introuvable", { status: 404 });
  return new Response(new Uint8Array(logo.data), {
    headers: { "Content-Type": logo.mime, "Cache-Control": "private, max-age=60", "X-Content-Type-Options": "nosniff" },
  });
}
