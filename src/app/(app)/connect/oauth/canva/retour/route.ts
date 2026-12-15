import { cookies } from "next/headers";
import { routeSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { CanvaError, finishCanvaConnect } from "@/lib/services/canva";
import { redirectTo } from "@/lib/http/redirect";

const FLOW_COOKIE = "altair_canva_oauth";
const withParam = (path: string, k: string, v: string) => `${path}${path.includes("?") ? "&" : "?"}${k}=${encodeURIComponent(v)}`;

/** Retour de la page de Canva : la connexion n'est enregistrée qu'après lecture réelle du compte. */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return redirectTo("/login", 302);
  if (!hasPermission(s.ctx, "marketing.manage")) return new Response("Accès refusé", { status: 403 });
  const u = new URL(req.url);
  const jar = await cookies();
  const flow = jar.get(FLOW_COOKIE)?.value ?? null;
  jar.delete({ name: FLOW_COOKIE, path: "/connect/oauth" });
  let target: string;
  try {
    const r = await finishCanvaConnect(s.ctx, { code: u.searchParams.get("code"), state: u.searchParams.get("state"), error: u.searchParams.get("error") }, flow);
    target = withParam(r.back, "canva_relie", `Compte Canva « ${r.account} » relié.`);
  } catch (e) {
    if (!(e instanceof CanvaError)) console.error("[canva] retour de connexion", e);
    target = withParam("/affichage", "canva_erreur", e instanceof CanvaError ? e.message : "Connexion à Canva impossible pour le moment.");
  }
  return new Response(null, { status: 302, headers: { Location: target, "Cache-Control": "no-store" } });
}
