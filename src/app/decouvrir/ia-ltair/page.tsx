import type { Metadata } from "next";
import { SiteLink as Link } from "@/components/site/link";
import { AdaptiveShot, Captured, FinalCta, PageHero, SectionHead, delay } from "@/components/site/parts";
import { IALTAIR } from "@/lib/site/catalog";
import { IALTAIR_CERTITUDES, IALTAIR_LIMITES, IALTAIR_THEMES } from "@/lib/site/ialtair";
import { shotOg } from "@/lib/site/shots";
import { siteSignupOpen } from "@/lib/site/signup";
import { sitePageMeta } from "@/lib/site/social";

export const metadata: Metadata = sitePageMeta({
  title: "IA.LTAIR : interrogez votre restaurant",
  description:
    "Ventes, bénéfice, équipe, achats, hygiène : posez la question comme vous parlez. ALTAIR calcule la réponse avec vos données et dit ce qui manque.",
  path: "/decouvrir/ia-ltair",
  image: shotOg("/site/ialtair-d.webp", IALTAIR.shot.alt),
});

export default async function IaltairPage() {
  const signupOpen = await siteSignupOpen();
  return (
    <>
      <PageHero
        eyebrow="IA.LTAIR"
        title={
          <>
            Posez la question. <span className="st-grad">Lisez la réponse.</span>
          </>
        }
        lead="Écrivez comme vous parlez. ALTAIR cherche dans vos ventes, vos plannings, vos achats et vos relevés, calcule, et montre d'où vient chaque chiffre."
      >
        <Link href={signupOpen ? "/inscription" : "/login"} className="st-btn st-btn-red">
          {signupOpen ? "Créer mon compte" : "Se connecter"}
        </Link>
      </PageHero>

      <section className="st-wrap py-16 sm:py-20">
        <div className="mx-auto max-w-5xl" data-reveal>
          <AdaptiveShot shot={IALTAIR.shot} eager />
        </div>
        <Captured />
      </section>

      <section className="st-wrap pb-20 sm:pb-24">
        <SectionHead
          eyebrow="Vos questions"
          title="Ce que vous pouvez demander."
          lead="Des exemples, tous posés dans l'application. La réponse dépend de ce que vous y tenez à jour et des comptes que vous reliez. Pour une règle du métier, elle cite sa source."
        />
        <ul className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {IALTAIR_THEMES.map((t, i) => (
            <li key={t.title} className="st-card p-6" data-reveal style={delay((i % 3) * 80)}>
              <h3 className="font-display text-xl font-bold tracking-[-0.02em]">{t.title}</h3>
              <ul className="mt-3 space-y-2">
                {t.questions.map((q) => (
                  <li key={q} className="text-body leading-relaxed text-muted">
                    «&nbsp;{q}&nbsp;»
                  </li>
                ))}
              </ul>
              {t.note && <p className="mt-4 text-body font-semibold leading-relaxed">{t.note}</p>}
            </li>
          ))}
        </ul>
      </section>

      <section className="border-y border-border bg-surface py-20 sm:py-24">
        <div className="st-wrap">
          <SectionHead
            eyebrow="Une réponse honnête"
            title="Il manque une donnée ? ALTAIR le dit."
            lead="Chaque réponse chiffrée porte une mention, pour savoir tout de suite si vous pouvez décider avec."
          />
          <ul className="mt-10 grid gap-4 lg:grid-cols-3">
            {IALTAIR_CERTITUDES.map((c, i) => (
              <li key={c.label} className="st-card p-6" data-reveal style={delay(i * 80)}>
                <h3 className="font-display text-xl font-bold tracking-[-0.02em]">{c.label}</h3>
                <p className="mt-2 text-body leading-relaxed text-muted">{c.text}</p>
              </li>
            ))}
          </ul>
          <div className="mx-auto mt-12 max-w-5xl" data-reveal>
            <AdaptiveShot
              shot={{
                src: "/site/ialtair_documents-d.webp",
                alt: "Question posée à IA.LTAIR : les documents qui expirent bientôt, avec ce qui reste à compléter",
              }}
            />
          </div>
          <Captured />
        </div>
      </section>

      <section className="st-wrap pt-20 sm:pt-24">
        <SectionHead eyebrow="Vos données" title="Une aide, pas un pilote automatique." />
        <ul className="mt-10 grid gap-4 lg:grid-cols-3">
          {IALTAIR_LIMITES.map((l, i) => (
            <li key={l.title} className="st-card p-6" data-reveal style={delay(i * 80)}>
              <h3 className="font-display text-xl font-bold tracking-[-0.02em]">{l.title}</h3>
              <p className="mt-2 text-body leading-relaxed text-muted">{l.text}</p>
            </li>
          ))}
        </ul>
      </section>
      <FinalCta signupOpen={signupOpen} />
    </>
  );
}
