import type { ReactNode } from "react";
import Link from "next/link";
import { AltairWordmark } from "@/components/brand/logo";
import { ALTAIR_COPYRIGHT, ALTAIR_ORIGIN } from "@/components/brand/origin";

/**
 * Cadre commun des pages de compte (connexion, inscription, mot de passe, vérification). Refonte du 20/12/2026
 * (« une page de connexion exceptionnelle, extrêmement simple ») : une seule colonne centrée sur fond clair, le logo,
 * un titre court, le formulaire posé à plat ; plus de panneau marine, de slogan ni d'arguments commerciaux.
 * `title` : titre de niveau 1 ; `subtitle` : une ligne de contexte facultative ; `brandTitle` (ancien appel) = « Connexion ».
 */
export function AuthShell({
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
  return (
    <main
      data-auth
      className="texte-courant brand-stripe flex min-h-dvh flex-col bg-canvas px-5 pt-[max(env(safe-area-inset-top),1rem)]"
    >
      <div
        className={`mx-auto flex w-full flex-1 flex-col justify-center py-10 ${wide ? "max-w-md" : "max-w-[22rem]"}`}
      >
        <Link href="/decouvrir" aria-label="ALTAIR, accueil du site" className="mx-auto w-fit rounded-xl">
          {/* Audit design D-19 (v0.753) : logo complet (aigle et nom), plus lisible que l'aigle seul. */}
          <AltairWordmark className="scale-125" />
        </Link>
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

/** Message court au-dessus d'un formulaire de compte (lien expiré, mot de passe enregistré…). */
export function AuthNotice({ tone, children }: { tone: "success" | "warning" | "danger"; children: ReactNode }) {
  const c = {
    success: "border-success/25 bg-success/8 text-success",
    warning: "border-warning/25 bg-warning/8 text-warning",
    danger: "border-danger/25 bg-danger/8 text-danger",
  }[tone];
  return (
    <p role={tone === "danger" ? "alert" : "status"} className={`mb-5 rounded-lg border px-3 py-2.5 text-sm ${c}`}>
      {children}
    </p>
  );
}
