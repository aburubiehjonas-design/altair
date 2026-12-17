import type { Metadata } from "next";
import { ArrowRight } from "lucide-react";
import { SiteLink as Link } from "@/components/site/link";
import { JsonLd } from "@/components/site/json-ld";
import { FinalCta, PageHero } from "@/components/site/parts";
import { moduleBySlug } from "@/lib/site/catalog";
import { ALTERNATIVES, ALT_CHECKED_LABEL, alternativePath } from "@/lib/site/alternatives";
import { breadcrumb } from "@/lib/site/schema";
import { siteSignupOpen } from "@/lib/site/signup";

export const metadata: Metadata = {
  title: "Alternatives gratuites à Combo, Skello, Traqfood, Yokitup et BackResto",
  description:
    "ALTAIR, l'alternative gratuite aux logiciels de restaurant payants : planning, pointeuse, HACCP, commandes et fiches techniques à 0 €. Comparaisons factuelles, prix publics sourcés et datés.",
  alternates: { canonical: "/decouvrir/alternatives" },
};

/** Index des pages « Alternative gratuite à … » (v0.377). */
export default async function AlternativesPage() {
  const signupOpen = await siteSignupOpen();
  return (
    <>
      <JsonLd data={[breadcrumb([{ name: "Alternatives gratuites", path: "/decouvrir/alternatives" }])]} />
      <PageHero
        eyebrow="Alternatives gratuites"
        title={
          <>
            Les mêmes besoins. <span className="st-grad">Sans abonnement.</span>
          </>
        }
        lead={`Vous payez un logiciel pour le planning, l'HACCP ou les commandes ? Voici, logiciel par logiciel, ce qu'ALTAIR couvre gratuitement, et ce qu'il ne fait pas. Prix publics relevés le ${ALT_CHECKED_LABEL}, avec leurs sources.`}
      >
        <Link href={signupOpen ? "/inscription" : "/login"} className="st-btn st-btn-red">
          {signupOpen ? "Commencer gratuitement" : "Se connecter"}
          <ArrowRight className="h-4 w-4" aria-hidden />
        </Link>
        <Link href="/decouvrir/comparateur" className="st-btn st-btn-white">
          Voir le comparateur
        </Link>
      </PageHero>
      <section className="st-wrap py-20 sm:py-28">
        <ul className="mx-auto grid max-w-5xl gap-4 sm:grid-cols-2">
          {ALTERNATIVES.map((a) => {
            const m = moduleBySlug(a.module)!;
            return (
              <li key={a.slug}>
                <Link
                  href={alternativePath(a.slug)}
                  className="group block h-full rounded-sheet border border-border bg-surface p-7 shadow-xs hover:shadow-pop"
                >
                  <span className="text-xs font-semibold uppercase tracking-[0.14em]" style={{ color: m.color }}>
                    {m.name}
                  </span>
                  <span className="mt-2 flex items-center justify-between font-display text-xl font-bold tracking-[-0.02em] text-fg">
                    {a.label}
                    <ArrowRight
                      className="h-4 w-4 text-muted transition-transform group-hover:translate-x-1"
                      aria-hidden
                    />
                  </span>
                  <span className="mt-2 block text-sm leading-relaxed text-muted">{a.whatItIs}</span>
                </Link>
              </li>
            );
          })}
        </ul>
        <p className="mx-auto mt-10 max-w-3xl text-center text-xs leading-relaxed text-muted">
          Les marques citées appartiennent à leurs propriétaires et ne sont mentionnées qu&apos;à titre de comparaison.
          ALTAIR n&apos;est affilié à aucun de ces éditeurs.
        </p>
      </section>
      <FinalCta signupOpen={signupOpen} />
    </>
  );
}
