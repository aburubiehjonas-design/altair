import { cookies } from "next/headers";
import { routeSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import {
  assertCanReplace,
  beginGoogleConnect,
  compteARelier,
  GoogleAccountError,
} from "@/lib/services/account/google-account";
import { redirectTo } from "@/lib/http/redirect";
import { raisonLisible } from "@/lib/errors";
import { messageSigne } from "@/lib/web/message-signe";

const GOOGLE_FLOW_COOKIE = "altair_google_oauth";
const GOOGLE_BACK_COOKIE = "altair_google_back";
/** Page où revenir : Réglages › Connexions (v0.569 ; avant, Marketing › Google) ; la seule page où un compte se relie. */
const safeBack = (v: string | null) =>
  v === "/administration/connexions" ? v : v === "/reputation/google" ? "/administration/connexions" : null;

/** « Se connecter avec Google » : prépare la demande (état + PKCE dans un cookie chiffré) et envoie vers la page de Google. */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return redirectTo("/login", 302);
  if (!hasPermission(s.ctx, "connect.manage")) return new Response("Accès refusé", { status: 403 });
  try {
    await assertCanReplace(s.ctx);
    const { url, cookie } = beginGoogleConnect(s.ctx, undefined, undefined, await compteARelier(s.ctx));
    const jar = await cookies();
    const opts = {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax" as const,
      path: "/connect/oauth",
      maxAge: 600,
    };
    jar.set(GOOGLE_FLOW_COOKIE, cookie, opts);
    const back = safeBack(new URL(req.url).searchParams.get("retour"));
    if (back) jar.set(GOOGLE_BACK_COOKIE, back, opts);
    else jar.delete({ name: GOOGLE_BACK_COOKIE, path: "/connect/oauth" });
    return new Response(null, { status: 302, headers: { Location: url, "Cache-Control": "no-store" } });
  } catch (e) {
    const msg =
      e instanceof GoogleAccountError ? e.message : raisonLisible(e, "Connexion Google impossible pour le moment.");
    const back = safeBack(new URL(req.url).searchParams.get("retour")) ?? "/administration/connexions";
    return redirectTo(`${back}?erreur=${encodeURIComponent(messageSigne(s.user.id, msg))}`, 302);
  }
}
