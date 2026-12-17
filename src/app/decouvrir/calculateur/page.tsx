import type { Metadata } from "next";
import { SiteLink as Link } from "@/components/site/link";
import { ArrowRight } from "lucide-react";
import { SavingsCalculator } from "@/components/site/calculator";
import { FinalCta, PageHero } from "@/components/site/parts";
import { siteSignupOpen } from "@/lib/site/signup";

export const metadata: Metadata = {
  title: "Calculateur d'économies : combien vous coûtent vos logiciels ?",
  description:
    "Indiquez vos restaurants, vos salariés et les logiciels que vous payez : le calculateur affiche vos dépenses sur 1, 5 et 10 ans, et ce qu'ALTAIR vous ferait économiser.",
  alternates: { canonical: "/decouvrir/calculateur" },
};

export default async function CalculatorPage() {
  const signupOpen = await siteSignupOpen();
  return (
    <>
      <PageHero
        eyebrow="Calculateur d'économies"
        title={
          <>
            Combien vous coûtent <span className="st-grad">vos abonnements ?</span>
          </>
        }
        lead="Trois réglages, et le total apparaît : par mois, par an, sur cinq ans, sur dix ans."
      />
      <section className="st-wrap py-16 sm:py-24">
        <SavingsCalculator />
      </section>
      <p className="st-wrap pb-6 text-center">
        <Link href="/decouvrir/comparateur" className="st-link">
          Voir toutes les sources de prix
          <ArrowRight className="h-4 w-4" aria-hidden />
        </Link>
      </p>
      <FinalCta signupOpen={signupOpen} />
    </>
  );
}
