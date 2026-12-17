import { cookies } from "next/headers";
import { routeSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { GMAIL_FLOW_COOKIE, MailboxError, beginGmailConnect } from "@/lib/services/core/mailbox";
import { redirectTo } from "@/lib/http/redirect";

/** « Relier une boîte Gmail » : demande protégée (état + PKCE dans un cookie chiffré), puis page de Google. ?e= établissement de la boîte. */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return redirectTo("/login", 302);
  if (!hasPermission(s.ctx, "mail.manage")) return new Response("Accès refusé", { status: 403 });
  const e = new URL(req.url).searchParams.get("e");
  try {
    const { url, cookie } = await beginGmailConnect(s.ctx, e && /^[0-9a-f-]{36}$/i.test(e) ? e : null);
    (await cookies()).set(GMAIL_FLOW_COOKIE, cookie, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/connect/oauth",
      maxAge: 600,
    });
    return new Response(null, { status: 302, headers: { Location: url, "Cache-Control": "no-store" } });
  } catch (err) {
    const msg = err instanceof MailboxError ? err.message : "Connexion Gmail impossible pour le moment.";
    return redirectTo(`/boite-mail/boites?erreur=${encodeURIComponent(msg)}`, 302);
  }
}
