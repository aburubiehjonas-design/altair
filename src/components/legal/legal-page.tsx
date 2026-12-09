import type { ReactNode } from "react";
import Link from "next/link";
import { AltairMark } from "@/components/brand/logo";
import { ALTAIR_COPYRIGHT, ALTAIR_ORIGIN } from "@/components/brand/origin";

/** Date de rédaction du projet de texte (à mettre à jour à chaque modification). */
export const LEGAL_DRAFT_DATE = "29/11/2026";

/** Mise en page des textes juridiques publics, avec le bandeau « projet » tant qu'un professionnel ne les a pas validés. */
export function LegalPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="mx-auto max-w-3xl px-4 py-10">
      <div className="mb-6 flex items-center gap-3">
        <AltairMark className="h-10 w-10" />
        <Link href="/login" className="text-sm font-semibold tracking-[0.3em] text-fg">ALTAIR</Link>
      </div>
      <div role="note" className="mb-6 rounded-lg border border-warning/50 bg-warning/10 px-4 py-3 text-sm text-warning" data-legal-draft>
        <strong>Projet de texte à faire valider par un professionnel.</strong> Version de travail du {LEGAL_DRAFT_DATE}. Les passages « à compléter » doivent être renseignés avant toute utilisation définitive.
      </div>
      <h1 className="mb-6 text-2xl font-semibold text-fg">{title}</h1>
      <div className="space-y-6 text-sm leading-relaxed text-fg [&_h2]:mb-2 [&_h2]:text-base [&_h2]:font-semibold [&_li]:ml-5 [&_li]:list-disc [&_p]:text-fg/90">
        {children}
      </div>
      <p className="mt-10 flex flex-wrap gap-4 border-t border-border pt-4 text-xs text-muted">
        <Link href="/cgu" className="hover:text-fg">Conditions d&apos;utilisation</Link>
        <Link href="/confidentialite" className="hover:text-fg">Politique de confidentialité</Link>
        <Link href="/inscription" className="hover:text-fg">Créer un compte</Link>
        <Link href="/login" className="hover:text-fg">Connexion</Link>
      </p>
      <p className="mt-3 text-xs text-muted" data-brand-origin>{ALTAIR_COPYRIGHT} · {ALTAIR_ORIGIN}</p>
    </main>
  );
}

/** Mention visible d'une information manquante (jamais inventée). */
export const ToComplete = ({ what }: { what: string }) => <mark className="rounded bg-warning/20 px-1 text-warning">à compléter : {what}</mark>;
