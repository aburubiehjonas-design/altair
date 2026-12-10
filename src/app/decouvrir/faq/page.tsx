import type { Metadata } from "next";
import { headers } from "next/headers";
import { FinalCta, PageHero } from "@/components/site/parts";
import { FaqList } from "@/components/site/scenes";
import { FAQ } from "@/lib/site/catalog";
import { signupAvailability } from "@/lib/services/signup";

export const metadata: Metadata = { title: "Questions fréquentes sur ALTAIR", description: "ALTAIR est-il vraiment gratuit ? Quels modules sont disponibles ? Faut-il installer quelque chose ? Mes données sont-elles protégées ? Les réponses, sans détour.", alternates: { canonical: "/decouvrir/faq" } };

export default async function FaqPage() {
  const signupOpen = (await signupAvailability()).open;
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  const jsonLd = { "@context": "https://schema.org", "@type": "FAQPage", mainEntity: FAQ.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })) };
  return (
    <>
      <script nonce={nonce} type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }} />
      <PageHero eyebrow="FAQ" title={<>Vos questions. <span className="st-grad">Sans détour.</span></>} lead="Tout ce que l'on nous demande avant de créer un compte." />
      <section className="st-wrap py-20 sm:py-28"><FaqList items={FAQ} /></section>
      <FinalCta signupOpen={signupOpen} />
    </>
  );
}
