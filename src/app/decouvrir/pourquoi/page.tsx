import { fr } from "@/lib/site/typo";
import type { Metadata } from "next";
import { sitePageMeta } from "@/lib/site/social";
import { SiteLink as Link } from "@/components/site/link";
import { ArrowRight } from "lucide-react";
import { ALTAIR_ORIGIN } from "@/components/brand/origin";
import { AdaptiveShot, Captured, FinalCta, PageHero, SectionHead, delay } from "@/components/site/parts";
import { siteSignupOpen } from "@/lib/site/signup";

export const metadata: Metadata = sitePageMeta({
  title: "Pourquoi ALTAIR, créé par un restaurateur",
  description:
    "ALTAIR a été créé par un restaurateur pour que chaque restaurant, même le plus petit, ait au même endroit les outils d'un établissement bien tenu.",
  path: "/decouvrir/pourquoi",
});

const HOME_SHOT = {
  src: "/site/accueil-d.webp",
  alt: "Accueil d'ALTAIR : l'essentiel du jour, les chiffres clés, l'équipe, l'hygiène et les livraisons sur un seul écran",
};

const BELIEFS: [string, string][] = [
  [
    "Les petits établissements",
    "Un restaurant qui ouvre n'a pas le temps de chercher dix logiciels. Les outils de base d'un établissement bien tenu devraient être au même endroit, prêts à servir.",
  ],
  [
    "Ceux qui ne savent pas par où commencer",
    "Les logiciels du métier sont nombreux, chers et compliqués à comparer. ALTAIR réunit l'essentiel au même endroit, avec les mêmes gestes partout.",
  ],
  [
    "Ceux qui veulent juste que ça marche",
    "Pas de commercial, pas d'installation. Vous créez votre compte, vous choisissez vos modules, vous travaillez.",
  ],
];

export default async function WhyPage() {
  const signupOpen = await siteSignupOpen();
  return (
    <>
      <PageHero
        eyebrow={fr("Pourquoi ALTAIR ?")}
        title={
          <>
            Né dans un restaurant. <span className="st-grad">Fait pour tous.</span>
          </>
        }
        lead="ALTAIR n'a pas été dessiné dans un bureau, mais en cuisine et en salle. C'est la raison d'être du projet."
      />
      <section className="st-wrap st-serre py-24 sm:py-32">
        <div className="mx-auto max-w-3xl">
          <p
            className="font-display text-[clamp(1.5rem,3.2vw,2.3rem)] font-bold leading-[1.25] tracking-[-0.03em]"
            data-reveal
          >
            ALTAIR a été créé pour toutes celles et ceux qui veulent, au même endroit, les outils qui sont éparpillés
            ailleurs.
          </p>
          <p className="st-lead mt-8" data-reveal>
            Dans la restauration, on utilise un logiciel pour le planning, un autre pour l&apos;hygiène, un troisième
            pour les commandes. Chacun a ses accès, ses écrans et ses habitudes. Pour beaucoup de restaurants,
            c&apos;est trop&nbsp;: ils restent au papier, et prennent du retard.
          </p>
          <p className="st-lead mt-5" data-reveal>
            ALTAIR part de l&apos;idée inverse. Un seul outil, construit sur le terrain, ouvert à tous les restaurants,
            amélioré chaque semaine. Avec ALTAIR, tout le monde est aidé.
          </p>
          <p className="mt-8 border-l-2 border-aube pl-5 text-body italic text-muted" data-reveal data-brand-origin>
            {ALTAIR_ORIGIN}
          </p>
        </div>
        <div className="mx-auto mt-14 max-w-4xl" data-reveal>
          <AdaptiveShot shot={HOME_SHOT} />
          <Captured />
        </div>
      </section>
      <section className="border-y border-border bg-bg st-serre py-24 sm:py-32">
        <div className="st-wrap">
          <SectionHead eyebrow="Pour qui" title="L'entraide, au cœur du projet." />
          <ul className="st-bloc mx-auto mt-14 grid max-w-5xl gap-4 md:grid-cols-3">
            {BELIEFS.map(([t, d], i) => (
              <li key={t} className="st-card st-spot st-tilt p-7" data-reveal style={delay(i * 110)}>
                <h3 className="font-display text-xl font-bold tracking-[-0.02em]">{t}</h3>
                <p className="mt-3 text-body leading-relaxed text-muted">{fr(d)}</p>
              </li>
            ))}
          </ul>
          <div className="mx-auto mt-6 max-w-5xl rounded-sheet border border-border bg-surface p-7 sm:p-9" data-reveal>
            <h3 className="font-display text-xl font-bold tracking-[-0.02em]">L&apos;entraide, concrètement</h3>
            <p className="mt-3 text-body leading-relaxed text-muted">
              Chaque amélioration demandée par un restaurant arrive chez tous les autres, sans rien réinstaller&nbsp;:
              une nouvelle version sort presque chaque semaine. Vos données, elles, restent les vôtres&nbsp;:
              fournisseurs, produits et prix ne sont jamais partagés avec un autre restaurant.
            </p>
            <Link href="/decouvrir/securite" className="st-link mt-5">
              Comment vos données sont protégées
              <ArrowRight className="h-4 w-4" aria-hidden />
            </Link>
          </div>
        </div>
      </section>
      <FinalCta signupOpen={signupOpen} />
    </>
  );
}
