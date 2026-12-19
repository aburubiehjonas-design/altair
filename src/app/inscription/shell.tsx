import type { ReactNode } from "react";
import Link from "next/link";
import { BadgeCheck } from "lucide-react";
import { AltairMark, AltairWordmark } from "@/components/brand/logo";
import { ALTAIR_COPYRIGHT, ALTAIR_ORIGIN } from "@/components/brand/origin";

const POINTS = [
  "Votre SIRET suffit : la fiche de la société se remplit seule",
  "HACCP, RH & Planning, Achats, Marketing, Finance : vous choisissez vos modules",
  "Chaque chiffre affiche sa source et sa fiabilité",
];

/**
 * Cadre commun des pages publiques de compte (connexion, inscription, mot de passe) :
 * panneau d'encre marine avec le slogan en haut, sous le logo, et qui reste à l'écran pendant le défilement (Jonas, 14/12/2026), formulaire sur papier clair. `title` remplace le titre de niveau 1 par défaut.
 */
export function AuthShell({
  subtitle,
  children,
  wide,
  brandTitle = false,
  footer,
}: {
  subtitle: string;
  children: ReactNode;
  wide?: boolean;
  brandTitle?: boolean;
  footer?: ReactNode;
}) {
  return (
    <main className="grid min-h-dvh lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <aside className="ink relative hidden overflow-hidden bg-side lg:sticky lg:top-0 lg:flex lg:h-dvh lg:flex-col lg:self-start lg:p-12">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(70%_55%_at_85%_5%,var(--ink-glow),transparent_70%),radial-gradient(45%_45%_at_0%_100%,rgb(242_179_76/0.14),transparent_70%)]"
        />
        <div aria-hidden className="grain-grid pointer-events-none absolute inset-0 opacity-50" />
        <Link href="/" className="relative w-fit" aria-label="ALTAIR, accueil">
          <AltairWordmark />
        </Link>
        <div className="relative mt-14 xl:mt-20">
          <p className="text-hero font-extrabold leading-[1.04] tracking-[-0.04em] xl:text-hero-lg">
            Tout voir.
            <br />
            Tout comprendre.
            <br />
            <span className="font-serif font-normal tracking-[-0.02em] text-aube">Tout anticiper.</span>
          </p>
          <ul className="mt-8 space-y-3 text-sm text-muted">
            {POINTS.map((t) => (
              <li key={t} className="flex items-start gap-2.5">
                <BadgeCheck className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden />
                {t}
              </li>
            ))}
          </ul>
        </div>
        <div className="relative mt-auto pt-10 text-xs text-muted">
          <p>{ALTAIR_COPYRIGHT} · Gestion du restaurant</p>
          <p className="mt-1" data-brand-origin>
            {ALTAIR_ORIGIN}
          </p>
        </div>
      </aside>
      <div className="relative flex items-center justify-center px-4 py-10 sm:px-8">
        <div aria-hidden className="halo pointer-events-none absolute inset-x-0 top-0 h-72 lg:hidden" />
        <div className={`page-enter relative w-full ${wide ? "max-w-lg" : "max-w-sm"}`}>
          <div className="mb-7 flex flex-col items-center text-center lg:items-start lg:text-left">
            <AltairMark className="h-14 w-14 lg:hidden" />
            {brandTitle ? (
              <>
                <h1 className="mt-4 font-display text-xl font-bold tracking-[0.36em] text-fg lg:mt-0 lg:text-h1 lg:tracking-[-0.025em]">
                  <span className="lg:hidden">ALTAIR</span>
                  <span className="hidden lg:inline">Bon retour parmi nous</span>
                </h1>
                <p className="mt-2 text-sm text-muted">{subtitle}</p>
              </>
            ) : (
              <>
                <p className="mt-4 font-display text-xl font-bold tracking-[0.36em] text-fg lg:hidden">ALTAIR</p>
                <h1 className="mt-2 text-sm text-muted lg:mt-0 lg:font-display lg:text-h2 lg:font-bold lg:leading-tight lg:tracking-[-0.025em] lg:text-fg">
                  {subtitle}
                </h1>
              </>
            )}
          </div>
          <div className="rounded-panel border border-border bg-surface p-6 shadow-card sm:p-7">{children}</div>
          {footer}
          <p className="mt-6 text-center text-xs text-muted lg:hidden">
            {ALTAIR_COPYRIGHT} · {ALTAIR_ORIGIN}
          </p>
        </div>
      </div>
    </main>
  );
}
