import { ClearOfflineCopy } from "@/components/pwa/offline-planning";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthNotice } from "../inscription/notice";
import { AuthShell } from "../inscription/shell";
import { currentSession } from "@/lib/auth/session";
import { signupAvailability } from "@/lib/services/account/signup";
import { KeptInputNotice } from "@/components/shell/kept-input-notice";
import { LoginForm } from "./login-form";
import { ConnexionAide } from "@/components/help/connexion-aide";
import { safeReturnPath } from "@/lib/auth/return-path";
import { headers } from "next/headers";
import { storeAppFromUserAgent, storeAppPairingMode } from "@/lib/pwa/store-apps";
import { QrCode } from "lucide-react";

export const metadata: Metadata = {
  title: "Connexion",
  description: "Connectez-vous à ALTAIR pour retrouver votre restaurant.",
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{
    expire?: string;
    nouveau?: string;
    confirme?: string;
    suite?: string;
    acces?: string;
    compte?: string;
    quitte?: string;
    direction?: string;
  }>;
}) {
  const { expire, nouveau, confirme, acces, compte, quitte, direction, suite: rawSuite } = await searchParams;
  // Page à rouvrir après la connexion (icône d'un module sur l'écran d'accueil) : chemin interne vérifié seulement.
  const suite = safeReturnPath(rawSuite);
  const existing = await currentSession();
  if (existing && !existing.tablet) redirect(suite ?? "/");
  // Lien « Créer un compte » montré seulement quand l'inscription est vraiment possible (jamais un lien vers « indisponible »).
  // Application des stores (v0.333) : connexion seule ; l'inscription et le site se font dans le navigateur.
  const storeApp = storeAppFromUserAgent((await headers()).get("user-agent"));
  const signupOpen = !storeApp && (await signupAvailability()).open;
  return (
    <AuthShell
      brandTitle
      subtitle={storeApp ? storeApp.storeName : undefined}
      footer={
        <div className="mt-8 space-y-3 text-center text-sm">
          {signupOpen && (
            <p className="text-muted">
              Nouveau sur ALTAIR&nbsp;?{" "}
              <Link href="/inscription" className="font-medium text-accent hover:underline">
                Créer un compte
              </Link>
            </p>
          )}
          {!storeApp && (
            <p>
              <Link
                href="/decouvrir"
                className="text-muted hover:text-fg inline-flex min-h-6 items-center pointer-coarse:min-h-11"
              >
                ← Retour au site ALTAIR
              </Link>
            </p>
          )}
          <p className="text-xs text-muted">
            Connexion protégée&nbsp;: alerte à chaque connexion depuis un nouvel appareil.
          </p>
          {!storeApp && (
            <p className="text-xs text-muted">
              <Link href="/cgu" className="inline-flex min-h-6 items-center hover:text-fg pointer-coarse:min-h-11">
                Conditions
              </Link>{" "}
              ·{" "}
              <Link
                href="/confidentialite"
                className="inline-flex min-h-6 items-center hover:text-fg pointer-coarse:min-h-11"
              >
                Confidentialité
              </Link>{" "}
              ·{" "}
              <Link
                href="/mentions-legales"
                className="inline-flex min-h-6 items-center hover:text-fg pointer-coarse:min-h-11"
              >
                Mentions légales
              </Link>
            </p>
          )}
        </div>
      }
    >
      {expire && <AuthNotice tone="warning">Vérification expirée ou trop d&apos;essais. Reconnectez-vous.</AuthNotice>}
      {confirme && <AuthNotice tone="success">Adresse confirmée. Vous pouvez vous connecter.</AuthNotice>}
      {acces && <AuthNotice tone="success">Votre accès est prêt. Connectez-vous.</AuthNotice>}
      {compte === "supprime" && <AuthNotice tone="success">Votre compte est supprimé.</AuthNotice>}
      {direction === "transferee" && (
        <AuthNotice tone="success">
          La direction est transférée. Reconnectez-vous : vous êtes administrateur.
        </AuthNotice>
      )}
      {nouveau && <AuthNotice tone="success">Mot de passe enregistré.</AuthNotice>}
      <ClearOfflineCopy retour={!!suite && !quitte} />
      {suite && !quitte && <KeptInputNotice />}
      <LoginForm suite={suite} />
      {/* POINTEUSE, COMMANDE et HACCP (v0.343) : appareil partagé du restaurant, appairé sans compte personnel. La connexion
          par compte reste la première proposée. PLANNING et MARKETING : compte seulement. */}
      {storeAppPairingMode(storeApp) && (
        <div className="mt-6" data-store-pairing>
          <div className="mb-6 flex items-center gap-3 text-xs text-muted" aria-hidden>
            <span className="h-px flex-1 bg-border" />
            ou
            <span className="h-px flex-1 bg-border" />
          </div>
          <Link
            href="/tablette"
            className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-btn border border-border bg-surface px-3 text-sm font-semibold text-fg hover:border-border-strong"
          >
            <QrCode className="h-5 w-5 shrink-0" aria-hidden />
            Relier cet appareil
          </Link>
        </div>
      )}
      <ConnexionAide />
    </AuthShell>
  );
}
