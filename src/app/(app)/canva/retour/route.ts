import { routeSession } from "@/lib/auth/session";
import { CanvaError, resolveCanvaReturn } from "@/lib/services/canva";
import { redirectTo } from "@/lib/http/redirect";

/**
 * Bouton « Retour » de l'éditeur Canva (adresse de retour déclarée chez Canva, v0.279) : jeton vérifié, puis page qui
 * rapporte le design (export Canva → ALTAIR) en montrant la progression.
 */
export async function GET(req: Request) {
  const u = new URL(req.url);
  const s = await routeSession();
  if (!s?.ctx) return redirectTo(`/login?suite=${encodeURIComponent(u.pathname + u.search)}`, 302);
  let target: string;
  try {
    const d = await resolveCanvaReturn(s.ctx, u.searchParams.get("correlation_jwt") ?? "");
    target = d.kind === "carte" ? `/ma-carte/canva/${d.id}?rapporter=1` : `/affichage/canva/${d.id}?rapporter=1`;
  } catch (e) {
    if (!(e instanceof CanvaError)) console.error("[canva] retour", e);
    target = `/affichage?canva_erreur=${encodeURIComponent(e instanceof CanvaError ? e.message : "Retour de Canva illisible : rouvrez le design depuis ALTAIR.")}`;
  }
  return new Response(null, { status: 302, headers: { Location: target, "Cache-Control": "no-store" } });
}
