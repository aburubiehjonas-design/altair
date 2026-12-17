import type { Metadata } from "next";
import { FinalCta, PageHero } from "@/components/site/parts";
import { FaqList } from "@/components/site/scenes";
import { FAQ } from "@/lib/site/catalog";
import { siteSignupOpen } from "@/lib/site/signup";
import { JsonLd } from "@/components/site/json-ld";
import { faqPage } from "@/lib/site/schema";

export const metadata: Metadata = {
  title: "Questions fréquentes sur ALTAIR",
  description:
    "ALTAIR est-il vraiment gratuit ? Quels modules sont disponibles ? Faut-il installer quelque chose ? Mes données sont-elles protégées ? Les réponses, sans détour.",
  alternates: { canonical: "/decouvrir/faq" },
};

export default async function FaqPage() {
  const signupOpen = await siteSignupOpen();
  return (
    <>
      <JsonLd data={faqPage(FAQ)} />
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
        <FaqList items={FAQ} />
      </section>
      <FinalCta signupOpen={signupOpen} />
    </>
  );
}
