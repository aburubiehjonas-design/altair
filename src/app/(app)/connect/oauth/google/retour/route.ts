import { cookies } from "next/headers";
import { currentSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { finishGoogleConnect, GoogleAccountError } from "@/lib/services/google-account";

const FLOW_COOKIE = "altair_google_oauth";

/** Retour de la page de Google : la connexion est enregistrée seulement si l'identité du compte a pu être lue. */
export async function GET(req: Request) {
  const s = await currentSession();
  if (!s?.ctx) return Response.redirect(new URL("/login", req.url), 302);
  if (!hasPermission(s.ctx.role, "connect.manage")) return new Response("Accès refusé", { status: 403 });
  const u = new URL(req.url);
  const jar = await cookies();
  const flow = jar.get(FLOW_COOKIE)?.value ?? null;
  jar.delete({ name: FLOW_COOKIE, path: "/connect/oauth" });
  let target: string;
  try {
    const r = await finishGoogleConnect(s.ctx, { code: u.searchParams.get("code"), state: u.searchParams.get("state"), error: u.searchParams.get("error") }, flow);
    target = `/connect/comptes?relie=${encodeURIComponent(`Compte Google ${r.email} relié.`)}`;
  } catch (e) {
    const msg = e instanceof GoogleAccountError ? e.message : "Connexion Google impossible pour le moment.";
    target = `/connect/comptes?erreur=${encodeURIComponent(msg)}`;
  }
  return new Response(null, { status: 302, headers: { Location: target, "Cache-Control": "no-store" } });
}
