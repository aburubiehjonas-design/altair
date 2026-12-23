import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, ChevronLeft } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { SALARIE_GUIDES } from "@/lib/help";
import { Fold } from "@/components/help/fold";
import { GuideSteps } from "@/components/help/steps";
import { buttonClass } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "Aide" };

/**
 * Aide du salarié, dans Mon espace (audit 360° du 23/12/2026) : un compte « Mon planning » seul n'ouvre pas la page Aide
 * d'ALTAIR. Ses gestes à lui, en phrases courtes, puis à qui demander.
 */
export default async function MyHelpPage() {
  await requirePage("self.view");
  return (
    <div className="max-w-2xl">
      <Link
        href="/mon-planning/moi"
        className="-ml-1 mb-1 inline-flex min-h-11 items-center gap-1 text-sm font-medium text-muted"
      >
        <ChevronLeft className="h-4 w-4" aria-hidden /> Moi
      </Link>
      <h1 className="mb-4 text-h3 font-bold tracking-[-0.02em] text-fg">Aide</h1>
      <section
        className="divide-y divide-border rounded-2xl border border-border bg-surface px-4 shadow-xs"
        data-my-help
      >
        {SALARIE_GUIDES.map((g) => (
          <Fold key={g.slug} title={g.title} id={g.slug}>
            <GuideSteps guide={g} />
            <Link href={g.href} className={`${buttonClass("primary")} mt-4 w-full sm:w-auto`}>
              Ouvrir « {g.open} »
              <ArrowRight className="h-4 w-4" aria-hidden />
            </Link>
          </Fold>
        ))}
      </section>
      <section className="mt-4 rounded-2xl border border-border bg-surface px-4 py-4 text-sm shadow-xs">
        <h2 className="mb-1 text-body font-bold text-fg">Votre question n&apos;est pas ici ?</h2>
        <p className="leading-relaxed text-muted">
          Pour vos horaires, vos heures ou votre paie, demandez à votre responsable. Pour un problème dans
          l&apos;application, écrivez à ALTAIR.
        </p>
        <Link
          href="/idees?depuis=/mon-planning/aide&type=question"
          className={`${buttonClass("secondary")} mt-3 w-full sm:w-auto`}
        >
          Écrire à ALTAIR
        </Link>
      </section>
    </div>
  );
}
