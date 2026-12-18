import { cookies } from "next/headers";
import { routeSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { SocialError, finishMetaConnect } from "@/lib/services/marketing/social";
import { redirectTo } from "@/lib/http/redirect";

const FLOW_COOKIE = "altair_meta_oauth";
const withParam = (path: string, k: string, v: string) =>
  `${path}${path.includes("?") ? "&" : "?"}${k}=${encodeURIComponent(v)}`;

/** Retour de la fenêtre Facebook : la connexion n'est enregistrée qu'après lecture réelle des pages chez Meta. */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return redirectTo("/login", 302);
  if (!hasPermission(s.ctx, "connect.manage")) return new Response("Accès refusé", { status: 403 });
  const u = new URL(req.url);
  const jar = await cookies();
  const flow = jar.get(FLOW_COOKIE)?.value ?? null;
  jar.delete({ name: FLOW_COOKIE, path: "/connect/oauth" });
  let target: string;
  try {
    const r = await finishMetaConnect(
      s.ctx,
      { code: u.searchParams.get("code"), state: u.searchParams.get("state"), error: u.searchParams.get("error") },
      flow,
    );
    target = r.linked
      ? withParam(r.back, "meta_relie", `${r.linked} : relié.`)
      : withParam(r.back, "meta_choisir", "1");
  } catch (e) {
    if (!(e instanceof SocialError)) console.error("[meta] retour de connexion", e);
    target = withParam(
      "/administration/connexions",
      "meta_erreur",
      e instanceof SocialError ? e.message : "Connexion à Facebook impossible pour le moment.",
    );
  }
  return new Response(null, { status: 302, headers: { Location: target, "Cache-Control": "no-store" } });
}
