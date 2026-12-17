import type { Metadata } from "next";
import { SiteLink as Link } from "@/components/site/link";
import { ArrowRight } from "lucide-react";
import { ALTAIR_ORIGIN } from "@/components/brand/origin";
import { FinalCta, PageHero, SectionHead, delay } from "@/components/site/parts";
import { ZeroForever } from "@/components/site/scenes";
import { siteSignupOpen } from "@/lib/site/signup";

export const metadata: Metadata = {
  title: "Pourquoi ALTAIR est gratuit, et le restera",
  description:
    "ALTAIR ne sera jamais payant. Il a été créé par un restaurateur pour que chaque restaurant, même sans moyens, ait accès aux outils que d'autres facturent chaque mois.",
  alternates: { canonical: "/decouvrir/pourquoi" },
};

const BELIEFS: [string, string][] = [
  [
    "Ceux qui n'ont pas les moyens",
    "Un restaurant qui ouvre n'a pas à choisir entre son plan d'hygiène et son loyer. Les outils de base d'un établissement bien tenu ne devraient pas être un abonnement.",
  ],
  [
    "Ceux qui ne savent pas par où commencer",
    "Les logiciels du métier sont nombreux, chers et compliqués à comparer. ALTAIR réunit l'essentiel au même endroit, avec les mêmes gestes partout.",
  ],
  [
    "Ceux qui veulent juste que ça marche",
    "Pas de formule, pas d'option, pas de commercial. Vous créez votre compte, vous choisissez vos modules, vous travaillez.",
  ],
];

export default async function WhyPage() {
  const signupOpen = await siteSignupOpen();
  return (
    <>
      <PageHero
        eyebrow="Pourquoi ALTAIR ?"
        title={
          <>
            ALTAIR ne sera <span className="st-grad">jamais payant.</span>
          </>
        }
        lead="Ce n'est pas une offre de lancement. C'est la raison d'être du projet."
      />
      <section className="st-wrap py-24 sm:py-32">
        <div className="mx-auto max-w-3xl">
          <p
            className="font-display text-[clamp(1.5rem,3.2vw,2.3rem)] font-bold leading-[1.25] tracking-[-0.03em]"
            data-reveal
          >
            ALTAIR a été créé pour toutes celles et ceux qui veulent les outils qui sont payants ailleurs, et qui les
            trouvent gratuits ici.
          </p>
          <p className="st-lead mt-8" data-reveal>
            Dans la restauration, on paie un logiciel pour le planning, un autre pour l&apos;hygiène, un troisième pour
            les commandes. Chacun est facturé par mois, souvent par établissement, parfois par salarié. Pour beaucoup de
            restaurants, c&apos;est trop : ils restent au papier, et prennent du retard.
          </p>
          <p className="st-lead mt-5" data-reveal>
            ALTAIR part de l&apos;idée inverse. Un seul outil, construit sur le terrain, ouvert à tous les restaurants,
            amélioré chaque semaine. Avec ALTAIR, tout le monde est aidé.
          </p>
          <p className="mt-8 border-l-2 border-aube pl-5 text-body italic text-muted" data-reveal data-brand-origin>
            {ALTAIR_ORIGIN}
          </p>
        </div>
      </section>
      <section className="border-y border-border bg-bg py-24 sm:py-32">
        <div className="st-wrap">
          <SectionHead eyebrow="Pour qui" title="L'entraide, plutôt que l'abonnement." />
          <ul className="mx-auto mt-14 grid max-w-5xl gap-4 md:grid-cols-3">
            {BELIEFS.map(([t, d], i) => (
              <li key={t} className="st-card st-spot st-tilt p-7" data-reveal style={delay(i * 110)}>
                <h3 className="font-display text-xl font-bold tracking-[-0.02em]">{t}</h3>
                <p className="mt-3 text-body leading-relaxed text-muted">{d}</p>
              </li>
            ))}
          </ul>
          <div className="mx-auto mt-6 max-w-5xl rounded-sheet border border-border bg-surface p-7 sm:p-9" data-reveal>
            <h3 className="font-display text-xl font-bold tracking-[-0.02em]">L&apos;entraide, concrètement</h3>
            <p className="mt-3 text-body leading-relaxed text-muted">
              La base de produits du module Achats est commune : références, conditionnements et conditions de livraison
              sont partagés entre les membres. Un restaurant qui s&apos;inscrit démarre avec un catalogue déjà rempli,
              et chaque amélioration profite à tous.
            </p>
            <Link href="/decouvrir/modules/achats" className="st-link mt-5">
              Découvrir le module Achats
              <ArrowRight className="h-4 w-4" aria-hidden />
            </Link>
          </div>
        </div>
      </section>
      <ZeroForever full />
      <FinalCta signupOpen={signupOpen} />
    </>
  );
}
