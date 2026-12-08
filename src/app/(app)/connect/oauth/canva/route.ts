import { cookies } from "next/headers";
import { routeSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { CanvaError, beginCanvaConnect } from "@/lib/services/canva";

const CANVA_FLOW_COOKIE = "altair_canva_oauth";

/** « Relier mon compte Canva » (v0.279) : demande protégée (état + PKCE dans un cookie chiffré), puis page de Canva. */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return Response.redirect(new URL("/login", req.url), 302);
  if (!hasPermission(s.ctx, "marketing.manage")) return new Response("Accès refusé", { status: 403 });
  const u = new URL(req.url);
  const back = u.searchParams.get("retour");
  try {
    const { url, cookie } = await beginCanvaConnect(s.ctx, u.searchParams.get("etablissement") ?? "", back);
    (await cookies()).set(CANVA_FLOW_COOKIE, cookie, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/connect/oauth", maxAge: 600 });
    return new Response(null, { status: 302, headers: { Location: url, "Cache-Control": "no-store" } });
  } catch (e) {
    const msg = e instanceof CanvaError ? e.message : "Connexion à Canva impossible pour le moment.";
    if (!(e instanceof CanvaError)) console.error("[canva] connexion", e);
    const target = back && /^\/(ma-carte|affichage)/.test(back) ? back.split("?")[0]! : "/affichage";
    return Response.redirect(new URL(`${target}?canva_erreur=${encodeURIComponent(msg)}`, req.url), 302);
  }
}
