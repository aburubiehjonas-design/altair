import { cookies } from "next/headers";
import { routeSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { finishGoogleConnect, GoogleAccountError } from "@/lib/services/account/google-account";
import {
  GMAIL_FLOW_COOKIE,
  MailboxError,
  finishGmailConnect,
  isGmailFlow,
  syncMailAccount,
} from "@/lib/services/core/mailbox";
import { redirectTo } from "@/lib/http/redirect";
import { logged } from "@/lib/fallback";

const FLOW_COOKIE = "altair_google_oauth";

/**
 * Retour de la page de Google : la connexion est enregistrée seulement si l'identité du compte a pu être lue.
 * Même adresse de retour pour la connexion d'une boîte Gmail (ALTAIR Mail) : reconnue par son cookie et son état.
 */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return redirectTo("/login", 302);
  const u = new URL(req.url);
  const jar = await cookies();
  const gmailFlow = jar.get(GMAIL_FLOW_COOKIE)?.value ?? null;
  if (isGmailFlow(gmailFlow, u.searchParams.get("state"))) {
    jar.delete({ name: GMAIL_FLOW_COOKIE, path: "/connect/oauth" });
    let target: string;
    try {
      const r = await finishGmailConnect(
        s.ctx,
        { code: u.searchParams.get("code"), state: u.searchParams.get("state"), error: u.searchParams.get("error") },
        gmailFlow,
      );
      // Première lecture lancée tout de suite (sans attendre) ; le planificateur reprend ensuite toutes les 30 minutes.
      void syncMailAccount(r.id).catch(logged("google/retour", null));
      target = `/boite-mail/boites?relie=${encodeURIComponent(`Boîte ${r.email} reliée : lecture des 30 derniers jours en cours.`)}`;
    } catch (e) {
      const msg =
        e instanceof MailboxError || e instanceof GoogleAccountError
          ? e.message
          : "Connexion Gmail impossible pour le moment.";
      target = `/boite-mail/boites?erreur=${encodeURIComponent(msg)}`;
    }
    return new Response(null, { status: 302, headers: { Location: target, "Cache-Control": "no-store" } });
  }
  if (!hasPermission(s.ctx, "connect.manage")) return new Response("Accès refusé", { status: 403 });
  const flow = jar.get(FLOW_COOKIE)?.value ?? null;
  jar.delete({ name: FLOW_COOKIE, path: "/connect/oauth" });
  // Connexion lancée depuis Réglages › Connexions (v0.569) : retour sur cette page.
  const back =
    jar.get("altair_google_back")?.value === "/administration/connexions"
      ? "/administration/connexions"
      : "/connect/comptes";
  jar.delete({ name: "altair_google_back", path: "/connect/oauth" });
  let target: string;
  try {
    const r = await finishGoogleConnect(
      s.ctx,
      { code: u.searchParams.get("code"), state: u.searchParams.get("state"), error: u.searchParams.get("error") },
      flow,
    );
    target = `${back}?relie=${encodeURIComponent(`Compte Google ${r.email} relié.`)}`;
  } catch (e) {
    const msg = e instanceof GoogleAccountError ? e.message : "Connexion Google impossible pour le moment.";
    target = `${back}?erreur=${encodeURIComponent(msg)}`;
  }
  return new Response(null, { status: 302, headers: { Location: target, "Cache-Control": "no-store" } });
}
