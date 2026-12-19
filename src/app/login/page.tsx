import { ClearOfflineCopy } from "@/components/pwa/offline-planning";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthShell } from "../inscription/shell";
import { currentSession } from "@/lib/auth/session";
import { signupAvailability } from "@/lib/services/account/signup";
import { LoginForm } from "./login-form";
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
  searchParams: Promise<{ expire?: string; nouveau?: string; confirme?: string; suite?: string; acces?: string }>;
}) {
  const { expire, nouveau, confirme, acces, suite: rawSuite } = await searchParams;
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
      subtitle={
        storeApp
          ? `${storeApp.storeName} : connectez-vous avec votre compte ALTAIR.`
          : "Connectez-vous pour retrouver votre restaurant."
      }
      footer={
        <>
          {!storeApp && (
            <p className="mt-5 text-center text-sm lg:text-left">
              <Link href="/decouvrir" className="font-medium text-accent hover:underline">
                ← Retour au site ALTAIR
              </Link>
            </p>
          )}
          {signupOpen && (
            <p className="mt-3 text-center text-sm lg:text-left">
              <Link href="/inscription" className="font-medium text-accent hover:underline">
                Créer un compte pour mon restaurant
              </Link>
            </p>
          )}
          <p className="mt-4 text-center text-xs text-muted lg:text-left">
            <Link href="/mentions-legales" className="hover:text-fg">
              Mentions légales
            </Link>{" "}
            ·{" "}
            <Link href="/cgu" className="hover:text-fg">
              Conditions d&apos;utilisation
            </Link>{" "}
            ·{" "}
            <Link href="/confidentialite" className="hover:text-fg">
              Confidentialité
            </Link>
          </p>
          <p className="mt-2 text-center text-xs text-muted lg:text-left">
            Connexion protégée : alerte à chaque connexion depuis un nouvel appareil.
          </p>
        </>
      }
    >
      {expire && (
        <p
          role="status"
          className="mb-4 rounded-lg border border-warning/40 bg-warning/5 px-3 py-2 text-sm text-warning"
        >
          Vérification expirée ou trop d&apos;essais. Reconnectez-vous.
        </p>
      )}
      {confirme && (
        <p
          role="status"
          className="mb-4 rounded-lg border border-success/40 bg-success/5 px-3 py-2 text-sm text-success"
        >
          Adresse e-mail confirmée. Connectez-vous pour démarrer.
        </p>
      )}
      {acces && (
        <p
          role="status"
          className="mb-4 rounded-lg border border-success/40 bg-success/5 px-3 py-2 text-sm text-success"
        >
          Votre accès est déjà créé. Connectez-vous avec votre e-mail et votre mot de passe.
        </p>
      )}
      {nouveau && (
        <p
          role="status"
          className="mb-4 rounded-lg border border-success/40 bg-success/5 px-3 py-2 text-sm text-success"
        >
          Mot de passe enregistré. Connectez-vous avec le nouveau.
        </p>
      )}
      <ClearOfflineCopy />
      <LoginForm suite={suite} />
      <p className="mt-4 text-center text-sm">
        <Link href="/mot-de-passe-oublie" className="font-medium text-accent hover:underline">
          Mot de passe oublié ?
        </Link>
      </p>
      {/* POINTEUSE, COMMANDE et HACCP (v0.343) : appareil partagé du restaurant, appairé sans compte personnel. La connexion
          par compte reste la première proposée. PLANNING et MARKETING : compte seulement. */}
      {storeAppPairingMode(storeApp) && (
        <div className="mt-6 border-t border-border pt-5" data-store-pairing>
          <Link
            href="/tablette"
            className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-border bg-surface px-3 py-2 text-body font-semibold text-fg shadow-xs hover:border-border-strong"
          >
            <QrCode className="h-5 w-5 shrink-0" aria-hidden />
            Appairer avec un QR code ou un code
          </Link>
          <p className="mt-2 text-center text-xs text-muted">Appareil partagé du restaurant, sans compte personnel.</p>
        </div>
      )}
    </AuthShell>
  );
}
