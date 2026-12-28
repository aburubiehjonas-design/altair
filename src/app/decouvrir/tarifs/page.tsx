import { offerShown } from "@/lib/billing/switch";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { sitePageMeta } from "@/lib/site/social";
import { FinalCta, PageHero } from "@/components/site/parts";
import { FaqList } from "@/components/site/scenes";
import { LaunchPlaces, PriceCards } from "@/components/site/pricing";
import { JsonLd } from "@/components/site/json-ld";
import { breadcrumb, faqPage } from "@/lib/site/schema";
import { PRICING_FAQ } from "@/lib/site/pricing-faq";
import { siteLaunchPlaces } from "@/lib/site/launch";
import { siteSignupOpen } from "@/lib/site/signup";

export const metadata: Metadata = sitePageMeta({
  title: "Tarifs du logiciel de restaurant",
  description:
    "249 € HT par mois et par restaurant, tous les modules compris, engagement d'un an. 6 mois gratuits pour les 10 premiers membres, puis 2 mois d'essai.",
  path: "/decouvrir/tarifs",
});
export const dynamic = "force-dynamic";

/** Tarifs (décisions du porteur des 21 et 25/12/2026) : places de lancement réelles, formule unique, groupes. */
export default async function PricingPage() {
  if (!offerShown()) redirect("/decouvrir");
  const [signupOpen, places] = await Promise.all([siteSignupOpen(), siteLaunchPlaces()]);
  return (
    <>
      <JsonLd data={[breadcrumb([{ name: "Tarifs", path: "/decouvrir/tarifs" }]), faqPage(PRICING_FAQ)]} />
      <PageHero
        eyebrow="Tarifs"
        title={
          <>
            Un seul prix.
            <br />
            <span className="st-grad">Tous les modules.</span>
          </>
        }
        lead="Le même prix pour tous les restaurants, quel que soit le nombre de salariés. Vous essayez d'abord, gratuitement."
      />
      <section className="st-wrap pt-16 sm:pt-20">
        <LaunchPlaces places={places} />
      </section>
      <section className="st-wrap py-16 sm:py-20">
        <PriceCards signupOpen={signupOpen} steps />
      </section>
      <section className="border-t border-border bg-bg py-16 sm:py-20">
        <div className="st-wrap">
          <h2 className="st-h2 text-center">Vos questions sur le prix.</h2>
          <div className="mt-10">
            <FaqList items={PRICING_FAQ} />
          </div>
        </div>
      </section>
      <FinalCta signupOpen={signupOpen} prix={false} />
    </>
  );
}
