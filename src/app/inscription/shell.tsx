import type { ReactNode } from "react";
import { headers } from "next/headers";
import Link from "next/link";
import { AltairWordmark } from "@/components/brand/logo";
import { ALTAIR_COPYRIGHT, ALTAIR_ORIGIN } from "@/components/brand/origin";
import { storeAppFromUserAgent } from "@/lib/pwa/store-apps";

/**
 * Cadre commun des pages de compte (connexion, inscription, mot de passe, vérification). Refonte du 20/12/2026
 * (« une page de connexion exceptionnelle, extrêmement simple ») : une seule colonne centrée sur fond clair, le logo,
 * un titre court, le formulaire posé à plat ; plus de panneau marine, de slogan ni d'arguments commerciaux.
 * `title` : titre de niveau 1 ; `subtitle` : une ligne de contexte facultative ; `brandTitle` (ancien appel) = « Connexion ».
 */
export async function AuthShell({
  title,
  subtitle,
  children,
  wide,
  brandTitle = false,
  footer,
}: {
  title?: string;
  subtitle?: string | undefined;
  children: ReactNode;
  wide?: boolean;
  brandTitle?: boolean;
  footer?: ReactNode;
}) {
  // Ancien appel : sans `title`, la phrase passée en `subtitle` sert de titre (sauf pour la connexion).
  const heading = title ?? (brandTitle ? "Connexion" : (subtitle ?? ""));
  const line = title || brandTitle ? subtitle : undefined;
  // Audit design D-19 (v0.753) : logo complet (aigle et nom), plus lisible que l'aigle seul.
  const logo = <AltairWordmark className="scale-125" />;
  // Appli HACCP, tour 133 : le site n'est pas dans les applis des stores, le logo y menait à une impasse.
  const app = storeAppFromUserAgent((await headers()).get("user-agent"));
  return (
    <main
      data-auth
      className="texte-courant brand-stripe flex min-h-dvh flex-col bg-canvas px-5 pt-[max(var(--encoche-haut,env(safe-area-inset-top)),1rem)]"
    >
      <div className={`mx-auto flex w-full flex-1 flex-col justify-center py-10 ${wide ? "max-w-md" : "max-w-88"}`}>
        {app ? (
          <div className="mx-auto w-fit">{logo}</div>
        ) : (
          <Link href="/decouvrir" aria-label="ALTAIR, accueil du site" className="mx-auto w-fit rounded-xl">
            {logo}
          </Link>
        )}
        <h1 className="mt-6 text-center text-2xl font-semibold tracking-[-0.02em] text-fg">{heading}</h1>
        {line && <p className="mt-1.5 text-center text-sm text-muted">{line}</p>}
        <div className="mt-8">{children}</div>
        {footer}
      </div>
      <p className="mx-auto max-w-md pb-[max(env(safe-area-inset-bottom),1.25rem)] text-center text-xs text-muted">
        {ALTAIR_COPYRIGHT} · <span data-brand-origin>{ALTAIR_ORIGIN}</span>
      </p>
    </main>
  );
}
