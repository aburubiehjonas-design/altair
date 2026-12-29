import { cookies } from "next/headers";
import { routeSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { finishGoogleConnect, GoogleAccountError } from "@/lib/services/account/google-account";
import { redirectTo } from "@/lib/http/redirect";
import { raisonLisible } from "@/lib/errors";
import { pluriel } from "@/lib/format/pluriel";
import { messageSigne } from "@/lib/web/message-signe";

const FLOW_COOKIE = "altair_google_oauth";

/** Un autre compte a pris la place : ce qui est parti avec l'ancien était tu (C04-421). */
const suiteRemplacement = (r: { account: string | null; avis: number }) =>
  ` à la place ${r.account ? `de ${r.account}` : "du précédent"}.${r.avis ? ` ${pluriel(r.avis, "avis lu avec l'ancien compte retiré", "avis lus avec l'ancien compte retirés")}.` : ""} Les réponses et actualités automatiques sont coupées : choisissez votre fiche ci-dessous, puis rallumez-les. Si c'était une erreur, reliez l'ancien compte.`;

/**
 * Retour de la page de Google : la connexion est enregistrée seulement si l'identité du compte a pu être lue.
 */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return redirectTo("/login", 302);
  const u = new URL(req.url);
  const jar = await cookies();
  if (!hasPermission(s.ctx, "connect.manage")) return new Response("Accès refusé", { status: 403 });
  const flow = jar.get(FLOW_COOKIE)?.value ?? null;
  jar.delete({ name: FLOW_COOKIE, path: "/connect/oauth" });
  // Réglages › Connexions est la seule page où un compte se relie (« Comptes à relier » est masquée).
  const back = "/administration/connexions";
  jar.delete({ name: "altair_google_back", path: "/connect/oauth" });
  const avec = (k: "relie" | "erreur", texte: string) =>
    `${back}?${k}=${encodeURIComponent(messageSigne(s.user.id, texte))}`;
  let target: string;
  try {
    const r = await finishGoogleConnect(
      s.ctx,
      { code: u.searchParams.get("code"), state: u.searchParams.get("state"), error: u.searchParams.get("error") },
      flow,
    );
    target = r.businessProfile
      ? avec("relie", `Compte Google ${r.email} relié${r.remplace ? suiteRemplacement(r.remplace) : "."}`)
      : avec(
          "erreur",
          `Compte Google ${r.email} relié, mais sans l'accès à vos fiches : reliez-le à nouveau et cochez la gestion de vos fiches d'établissement sur la page de Google.`,
        );
  } catch (e) {
    const msg =
      e instanceof GoogleAccountError ? e.message : raisonLisible(e, "Connexion Google impossible pour le moment.");
    target = avec("erreur", msg);
  }
  return new Response(null, { status: 302, headers: { Location: target, "Cache-Control": "no-store" } });
}
