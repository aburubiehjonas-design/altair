import type { Metadata } from "next";
import { sitePageMeta } from "@/lib/site/social";
import { ArrowRight } from "lucide-react";
import { SiteLink as Link } from "@/components/site/link";
import { JsonLd } from "@/components/site/json-ld";
import { FinalCta, PageHero } from "@/components/site/parts";
import { moduleBySlug } from "@/lib/site/catalog";
import { CONSEILS, CONSEILS_HOME, conseilPath } from "@/lib/site/conseils";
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
        <ul className="mx-auto grid max-w-5xl gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {CONSEILS.map((c) => {
            const m = moduleBySlug(c.module)!;
            return (
              <li key={c.slug}>
                <Link
                  href={conseilPath(c.slug)}
                  className="group flex h-full flex-col rounded-2xl border border-border bg-surface p-6 shadow-xs hover:shadow-pop"
                >
                  <span className="text-xs font-semibold uppercase tracking-[0.14em]" style={{ color: m.color }}>
                    {m.name}
                  </span>
                  <span className="mt-3 font-display text-lg font-bold leading-snug text-fg">{c.label}</span>
                  <span className="mt-2 flex-1 text-body leading-relaxed text-muted">{c.metaDescription}</span>
                  <span className="st-link mt-4 font-semibold">
                    Lire
                    <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" aria-hidden />
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </section>
      <FinalCta signupOpen={signupOpen} />
    </>
  );
}
