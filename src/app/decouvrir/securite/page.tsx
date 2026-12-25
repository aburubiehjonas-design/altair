import type { Metadata } from "next";
import { sitePageMeta } from "@/lib/site/social";
import { SiteIcon } from "@/components/site/icons";
import { FinalCta, PageHero, delay } from "@/components/site/parts";
import { SECURITY } from "@/lib/site/catalog";
import { siteSignupOpen } from "@/lib/site/signup";
import { frShown } from "@/lib/site/typo";

export const metadata: Metadata = sitePageMeta({
  title: "Sécurité, confidentialité et fiabilité d'ALTAIR",
  description:
    "Données cloisonnées, mots de passe hachés, rôles par module, journal d'audit, sauvegardes chaque nuit : ce qui protège réellement vos données dans ALTAIR.",
  path: "/decouvrir/securite",
});

export default async function SecurityPage() {
  const signupOpen = await siteSignupOpen();
  return (
    <>
      <PageHero
        eyebrow="Confiance et sécurité"
        title={
          <>
            Vos données restent <span className="st-grad">les vôtres.</span>
          </>
        }
        lead="Vous nous confiez votre équipe, vos fournisseurs et votre hygiène. Voici, sans embellissement, ce qui est en place pour les protéger."
      />
      <section className="st-wrap py-20 sm:py-28">
        <ul className="st-bloc st-icones st-plein grid gap-4 sm:grid-cols-2">
          {SECURITY.map((s, i) => (
            <li
              key={s.title}
              className="st-card st-spot st-ligne flex gap-5 p-6 sm:p-8"
              data-reveal
              style={delay((i % 2) * 90)}
            >
              <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-accent-soft text-accent">
                <SiteIcon name={s.icon} className="h-5 w-5" />
              </span>
              <div>
                <h2 className="font-display text-xl font-bold tracking-[-0.02em]">{s.title}</h2>
                <p className="mt-2 text-body leading-relaxed text-muted">{frShown(s.text)}</p>
              </div>
            </li>
          ))}
        </ul>
        <p className="mx-auto mt-10 max-w-2xl text-center text-sm leading-relaxed text-muted">
          Une question précise sur la sécurité ou sur vos données personnelles&nbsp;? La page{" "}
          <a href="/confidentialite" className="font-medium text-accent underline-offset-2 hover:underline">
            Confidentialité
          </a>{" "}
          détaille les traitements et vos droits.
        </p>
      </section>
      <FinalCta signupOpen={signupOpen} />
    </>
  );
}
