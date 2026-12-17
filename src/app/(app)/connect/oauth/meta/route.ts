import { cookies } from "next/headers";
import { routeSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { SocialError, beginMetaConnect, metaBack } from "@/lib/services/marketing/social";
import { redirectTo } from "@/lib/http/redirect";

const META_FLOW_COOKIE = "altair_meta_oauth";
const withParam = (path: string, k: string, v: string) =>
  `${path}${path.includes("?") ? "&" : "?"}${k}=${encodeURIComponent(v)}`;

/** « Relier Facebook et Instagram » (v0.449) : demande protégée (état dans un cookie chiffré), puis fenêtre de connexion Facebook. */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return redirectTo("/login", 302);
  if (!hasPermission(s.ctx, "connect.manage")) return new Response("Accès refusé", { status: 403 });
  const u = new URL(req.url);
  const back = metaBack(u.searchParams.get("retour"));
  try {
    const { url, cookie } = await beginMetaConnect(s.ctx, u.searchParams.get("etablissement") ?? "", back);
    (await cookies()).set(META_FLOW_COOKIE, cookie, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/connect/oauth",
      maxAge: 600,
    });
    return new Response(null, { status: 302, headers: { Location: url, "Cache-Control": "no-store" } });
  } catch (e) {
    if (!(e instanceof SocialError)) console.error("[meta] connexion", e);
    const msg = e instanceof SocialError ? e.message : "Connexion à Facebook impossible pour le moment.";
    return new Response(null, {
      status: 302,
      headers: { Location: withParam(back, "meta_erreur", msg), "Cache-Control": "no-store" },
    });
  }
}
