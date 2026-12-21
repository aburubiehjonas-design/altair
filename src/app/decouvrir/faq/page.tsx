import type { Metadata } from "next";
import { sitePageMeta } from "@/lib/site/social";
import { FinalCta, PageHero } from "@/components/site/parts";
import { FaqList } from "@/components/site/scenes";
import { FAQ } from "@/lib/site/catalog";
import { PRICING_FAQ } from "@/lib/site/pricing-faq";
import { siteSignupOpen } from "@/lib/site/signup";
import { JsonLd } from "@/components/site/json-ld";
import { faqPage } from "@/lib/site/schema";

export const metadata: Metadata = sitePageMeta({
  title: "Questions fréquentes sur ALTAIR",
  description:
    "Quels modules sont ouverts ? Faut-il installer quelque chose ? Mes données sont-elles protégées ? Les réponses, sans détour.",
  path: "/decouvrir/faq",
});

/** Les questions sur le prix d'abord, les mêmes que sur la page Tarifs. */
const ALL = [...PRICING_FAQ, ...FAQ];

export default async function FaqPage() {
  const signupOpen = await siteSignupOpen();
  return (
    <>
      <JsonLd data={faqPage(ALL)} />
      <PageHero
        eyebrow="FAQ"
        title={
          <>
            Vos questions. <span className="st-grad">Sans détour.</span>
          </>
        }
        lead="Tout ce que l'on nous demande avant de créer un compte."
      />
      <section className="st-wrap py-20 sm:py-28">
        <FaqList items={ALL} />
      </section>
      <FinalCta signupOpen={signupOpen} />
    </>
  );
}
