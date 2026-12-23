import type { ReactNode } from "react";
import { headers } from "next/headers";
import { storeAppFromUserAgent } from "@/lib/pwa/store-apps";
import Link from "next/link";
import { AltairMark } from "@/components/brand/logo";
import { ALTAIR_COPYRIGHT, ALTAIR_ORIGIN } from "@/components/brand/origin";
import { LEGAL_VERSION_LABEL } from "@/lib/site/legal";

/** Mise en page des textes juridiques publics (mentions légales, CGU, confidentialité, sous-traitance), avec leur date de version. */
export async function LegalPage({ title, children }: { title: string; children: ReactNode }) {
  // Dans une application des stores, aucun lien de création de compte (règle Apple 3.1.1, refus du 16/12/2026).
  const inStoreApp = !!storeAppFromUserAgent((await headers()).get("user-agent"));
  return (
    <main className="mx-auto max-w-3xl px-4 py-10">
      <div className="mb-6 flex items-center gap-3">
        <AltairMark className="h-10 w-10" />
        <Link
          href="/login"
          className="text-sm font-semibold tracking-[0.3em] text-fg inline-flex min-h-6 items-center pointer-coarse:min-h-11"
        >
          ALTAIR
        </Link>
      </div>
      <h1 className="mb-1 text-2xl font-semibold text-fg">{title}</h1>
      <p className="mb-6 text-xs text-muted" data-legal-version>
        Version du {LEGAL_VERSION_LABEL}
      </p>
      <div className="space-y-6 text-sm leading-relaxed text-fg [&_h2]:mb-2 [&_h2]:text-base [&_h2]:font-semibold [&_li]:ml-5 [&_li]:list-disc [&_p]:text-fg">
        {children}
      </div>
      <p className="mt-10 flex flex-wrap gap-4 border-t border-border pt-4 text-xs text-muted">
        <Link href="/mentions-legales" className="hover:text-fg">
          Mentions légales
        </Link>
        <Link href="/cgu" className="hover:text-fg">
          Conditions d&apos;utilisation
        </Link>
        <Link href="/confidentialite" className="hover:text-fg">
          Politique de confidentialité
        </Link>
        <Link href="/sous-traitance" className="hover:text-fg">
          Sous-traitance des données
        </Link>
        <Link href="/assistance" className="hover:text-fg">
          Assistance
        </Link>
        {!inStoreApp && (
          <Link href="/inscription" className="hover:text-fg">
            Créer un compte
          </Link>
        )}
        <Link href="/login" className="hover:text-fg">
          Connexion
        </Link>
      </p>
      <p className="mt-3 text-xs text-muted" data-brand-origin>
        {ALTAIR_COPYRIGHT} · {ALTAIR_ORIGIN}
      </p>
    </main>
  );
}

/** Valeur juridique ou mention « à compléter » si elle manque (jamais inventée). */
export const Value = ({ v, what }: { v: string | null | undefined; what: string }) =>
  v ? <>{v}</> : <ToComplete what={what} />;

/** Mention visible d'une information manquante (jamais inventée). */
export const ToComplete = ({ what }: { what: string }) => (
  <mark className="rounded bg-warning/20 px-1 text-warning">à compléter : {what}</mark>
);
