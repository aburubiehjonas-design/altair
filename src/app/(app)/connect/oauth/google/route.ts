import { cookies } from "next/headers";
import { currentSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { beginGoogleConnect, GoogleAccountError } from "@/lib/services/google-account";

const GOOGLE_FLOW_COOKIE = "altair_google_oauth";

/** « Se connecter avec Google » : prépare la demande (état + PKCE dans un cookie chiffré) et envoie vers la page de Google. */
export async function GET(req: Request) {
  const s = await currentSession();
  if (!s?.ctx) return Response.redirect(new URL("/login", req.url), 302);
  if (!hasPermission(s.ctx.role, "connect.manage")) return new Response("Accès refusé", { status: 403 });
  try {
    const { url, cookie } = beginGoogleConnect(s.ctx);
    (await cookies()).set(GOOGLE_FLOW_COOKIE, cookie, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/connect/oauth", maxAge: 600 });
    return new Response(null, { status: 302, headers: { Location: url, "Cache-Control": "no-store" } });
  } catch (e) {
    const msg = e instanceof GoogleAccountError ? e.message : "Connexion Google impossible pour le moment.";
    return Response.redirect(new URL(`/connect/comptes?erreur=${encodeURIComponent(msg)}`, req.url), 302);
  }
}
