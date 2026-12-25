import type { Metadata } from "next";
import { sitePageMeta } from "@/lib/site/social";
import { ArrowRight } from "lucide-react";
import { SiteLink as Link } from "@/components/site/link";
import { JsonLd } from "@/components/site/json-ld";
import { SiteIcon } from "@/components/site/icons";
import { FinalCta, PageHero } from "@/components/site/parts";
import { moduleBySlug } from "@/lib/site/catalog";
import { CONSEIL_THEMES, CONSEILS, CONSEILS_HOME, conseilPath, dayFr } from "@/lib/site/conseils";
import { frShown } from "@/lib/site/typo";
import { breadcrumb } from "@/lib/site/schema";
import { siteSignupOpen } from "@/lib/site/signup";

export const metadata: Metadata = sitePageMeta({
  title: "Conseils pratiques pour restaurateurs",
  description:
    "Températures, traçabilité, plan de maîtrise sanitaire, durée du travail HCR, coût matière, commandes : des réponses claires et sourcées pour votre restaurant.",
  path: CONSEILS_HOME,
});

/** Index des conseils pratiques (référencement, 21/12/2026) : un article par question que se pose un restaurateur. */
export default async function ConseilsPage() {
  const signupOpen = await siteSignupOpen();
  return (
    <>
      <JsonLd data={breadcrumb([{ name: "Conseils pratiques", path: CONSEILS_HOME }])} />
      <PageHero
        eyebrow="Conseils pratiques"
        title={
          <>
            Les règles du métier. <span className="st-grad">Expliquées simplement.</span>
          </>
        }
        lead="Hygiène, équipe, achats : des réponses claires, avec leurs sources, aux questions que chaque restaurateur se pose."
      />
      <section className="st-wrap py-20 sm:py-28">
        <div className="mx-auto max-w-5xl space-y-14 sm:space-y-16">
          {CONSEIL_THEMES.map((t) => (
            <section key={t.key} aria-labelledby={`conseils-${t.key}`}>
              <h2
                id={`conseils-${t.key}`}
                className="font-display text-[clamp(1.6rem,3.4vw,2.4rem)] font-extrabold tracking-[-0.03em] text-fg"
              >
                {t.title}
              </h2>
              <ul className="mt-6 grid gap-4 sm:grid-cols-2">
                {CONSEILS.filter((c) => c.theme === t.key).map((c) => (
                  <li key={c.slug}>
                    <Link
                      href={conseilPath(c.slug)}
                      className="group flex h-full flex-col rounded-2xl border border-border bg-surface p-6 shadow-xs hover:shadow-pop"
                    >
                      <span className="flex items-center gap-3 font-display text-lg font-bold leading-snug text-fg">
                        <span
                          className="grid h-9 w-9 shrink-0 place-items-center rounded-xl"
                          style={{ background: moduleBySlug(c.module)!.soft, color: moduleBySlug(c.module)!.color }}
                        >
                          <SiteIcon name={moduleBySlug(c.module)!.icon} className="h-4 w-4" />
                        </span>
                        <span className="flex-1">{frShown(c.label)}</span>
                        <ArrowRight
                          className="h-4 w-4 shrink-0 transition-transform group-hover:translate-x-1"
                          style={{ color: moduleBySlug(c.module)!.color }}
                          aria-hidden
                        />
                      </span>
                      <span className="mt-3 text-body leading-relaxed text-muted">{frShown(c.metaDescription)}</span>
                      <span className="mt-auto pt-4 text-xs font-medium text-muted">
                        Sources relues le {dayFr(c.checkedOn)}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </section>
      <FinalCta signupOpen={signupOpen} />
    </>
  );
}
