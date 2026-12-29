import { cookies } from "next/headers";
import { routeSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { SocialError } from "@/lib/services/marketing/social-commun";
import { finishMetaConnect } from "@/lib/services/marketing/social-connexion";
import { redirectTo } from "@/lib/http/redirect";
import { ADS_BACK, finishMetaAdsConnect, isAdsFlow } from "@/lib/services/marketing/ads";
import { messageSigne } from "@/lib/web/message-signe";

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
  // Fenêtre Facebook en erreur (application indisponible, compte bloqué) : seulement `error_code`, lu comme un refus et non
  // comme une « demande expirée » qu'on relançait pour rien (C07-236).
  const error = u.searchParams.get("error") ?? u.searchParams.get("error_code");
  const signe = (texte: string) => messageSigne(s.user.id, texte);
  let target: string;
  // Publicité Meta (v0.639) : même adresse de retour, reconnue par le cookie chiffré de la demande.
  if (isAdsFlow(flow)) {
    try {
      const r = await finishMetaAdsConnect(
        s.ctx,
        { code: u.searchParams.get("code"), state: u.searchParams.get("state"), error },
        flow,
      );
      target = withParam(
        r.back,
        "pub_relie",
        signe(r.linked ? `${r.linked} : relié en lecture.` : "Choisissez le compte publicitaire."),
      );
    } catch (e) {
      if (!(e instanceof SocialError)) console.error("[meta] retour publicité", e);
      target = withParam(
        ADS_BACK,
        "pub_erreur",
        signe(e instanceof SocialError ? e.message : "Connexion impossible pour le moment."),
      );
    }
    return new Response(null, { status: 302, headers: { Location: target, "Cache-Control": "no-store" } });
  }
  try {
    const r = await finishMetaConnect(
      s.ctx,
      { code: u.searchParams.get("code"), state: u.searchParams.get("state"), error },
      flow,
    );
    target = r.linked
      ? withParam(r.back, "meta_relie", signe(`${r.linked} : relié.`))
      : withParam(r.back, "meta_choisir", "1");
  } catch (e) {
    if (!(e instanceof SocialError)) console.error("[meta] retour de connexion", e);
    target = withParam(
      "/administration/connexions",
      "meta_erreur",
      signe(e instanceof SocialError ? e.message : "Connexion à Facebook impossible pour le moment."),
    );
  }
  return new Response(null, { status: 302, headers: { Location: target, "Cache-Control": "no-store" } });
}
