import type { Metadata } from "next";
import { sitePageMeta } from "@/lib/site/social";
import { FinalCta, PageHero } from "@/components/site/parts";
import { FaqList } from "@/components/site/scenes";
import { LaunchPlaces, PriceCards } from "@/components/site/pricing";
import { JsonLd } from "@/components/site/json-ld";
import { faqPage } from "@/lib/site/schema";
import { PRICING_FAQ } from "@/lib/site/pricing-faq";
import { siteLaunchPlaces } from "@/lib/site/launch";
import { siteSignupOpen } from "@/lib/site/signup";

export const metadata: Metadata = sitePageMeta({
  title: "Tarifs du logiciel de restaurant",
  description:
    "69 € HT par module ou 249 € HT pour tous les modules, par mois et par établissement, sans engagement. 6 mois gratuits pour les 10 premiers membres.",
  path: "/decouvrir/tarifs",
});
export const dynamic = "force-dynamic";

/** Tarifs (offre payante, décision du porteur du 21/12/2026) : places de lancement réelles, deux formules, groupes. */
export default async function PricingPage() {
  const [signupOpen, places] = await Promise.all([siteSignupOpen(), siteLaunchPlaces()]);
  return (
    <>
      <JsonLd data={faqPage(PRICING_FAQ)} />
      <PageHero
        eyebrow="Tarifs"
        title={
          <>
            Un prix simple. <span className="st-grad">Sans engagement.</span>
          </>
        }
        lead="Payez un module ou prenez-les tous. Le prix est le même pour tous les restaurants, quel que soit le nombre de salariés."
      />
      <section className="st-wrap pt-16 sm:pt-20">
        <LaunchPlaces places={places} />
      </section>
      <section className="st-wrap py-16 sm:py-20">
        <PriceCards signupOpen={signupOpen} />
      </section>
      <section className="border-t border-border bg-bg py-16 sm:py-20">
        <div className="st-wrap">
          <h2 className="st-h2 text-center">Vos questions sur le prix.</h2>
          <div className="mt-10">
            <FaqList items={PRICING_FAQ} />
          </div>
        </div>
      </section>
      <FinalCta signupOpen={signupOpen} />
    </>
  );
}
