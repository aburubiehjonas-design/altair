import { offerShown } from "@/lib/billing/switch";
import { PRICING_FAQ } from "@/lib/site/pricing-faq";
import type { Metadata } from "next";
import { sitePageMeta } from "@/lib/site/social";
import { FinalCta, PageHero } from "@/components/site/parts";
import { FaqList } from "@/components/site/scenes";
import { FAQ, FAQ_THEMES, faqOf } from "@/lib/site/catalog";
import { SiteLink as Link } from "@/components/site/link";
import { CONTACT } from "@/lib/site/nav-links";
import { siteSignupOpen } from "@/lib/site/signup";
import { JsonLd } from "@/components/site/json-ld";
import { faqPage } from "@/lib/site/schema";

export const metadata: Metadata = sitePageMeta({
  title: "Questions fréquentes sur ALTAIR",
  description:
    "Quels modules sont ouverts ? Faut-il installer quelque chose ? Mes données sont-elles protégées ? Les réponses, sans détour.",
  path: "/decouvrir/faq",
});

export default async function FaqPage() {
  const signupOpen = await siteSignupOpen();
  return (
    <>
      <JsonLd data={faqPage([...(offerShown() ? PRICING_FAQ : []), ...FAQ])} />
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
        {FAQ_THEMES.map((t, i) => (
          <section key={t.id} aria-labelledby={t.id} className={i ? "mt-12 sm:mt-16" : undefined}>
            <h2
              id={t.id}
              className="mx-auto mb-4 max-w-3xl scroll-mt-24 font-display text-2xl font-bold tracking-[-0.02em]"
            >
              {t.title}
            </h2>
            <FaqList items={faqOf(t.starts)} />
          </section>
        ))}
        {offerShown() && (
          <section aria-labelledby="prix" className="mt-12 sm:mt-16">
            <h2
              id="prix"
              className="mx-auto mb-4 max-w-3xl scroll-mt-24 font-display text-2xl font-bold tracking-[-0.02em]"
            >
              Prix et abonnement
            </h2>
            <FaqList items={PRICING_FAQ} />
          </section>
        )}
        <p className="mx-auto mt-10 max-w-2xl text-center text-sm leading-relaxed text-muted">
          Votre question n&apos;est pas dans la liste&nbsp;?{" "}
          <Link href={CONTACT.href} className="font-medium text-accent underline-offset-2 hover:underline">
            Contactez&#8209;nous
          </Link>{" "}
          par e-mail ou par téléphone.
        </p>
      </section>
      <FinalCta signupOpen={signupOpen} />
    </>
  );
}
