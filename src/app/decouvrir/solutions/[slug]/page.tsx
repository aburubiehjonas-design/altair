import type { Metadata } from "next";
import { sitePageMeta } from "@/lib/site/social";
import { shotOg } from "@/lib/site/shots";
import { notFound } from "next/navigation";
import { ArrowRight, Check } from "lucide-react";
import { SiteLink as Link } from "@/components/site/link";
import { JsonLd } from "@/components/site/json-ld";
import { AdaptiveShot, Captured, FinalCta, PageHero } from "@/components/site/parts";
import { FaqList } from "@/components/site/scenes";
import { moduleBySlug } from "@/lib/site/catalog";
import { GUIDES, guideBySlug, guidePath } from "@/lib/site/guides";
import { breadcrumb, faqPage } from "@/lib/site/schema";
import { siteSignupOpen } from "@/lib/site/signup";

type Props = { params: Promise<{ slug: string }> };

export const dynamicParams = false;
export const generateStaticParams = () => GUIDES.map((g) => ({ slug: g.slug }));

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const g = guideBySlug((await params).slug);
  if (!g) return {};
  return sitePageMeta({
    title: g.metaTitle,
    description: g.metaDescription,
    path: guidePath(g.slug),
    type: "article",
    image: shotOg(g.shot.src, g.shot.alt),
  });
}

/** Page « Solution » (v0.341) : un besoin précis, expliqué en clair, relié au module qui y répond. */
export default async function GuidePage({ params }: Props) {
  const g = guideBySlug((await params).slug);
  if (!g) notFound();
  const m = moduleBySlug(g.module)!;
  const signupOpen = await siteSignupOpen();
  const others = GUIDES.filter((x) => x.slug !== g.slug);
  return (
    <>
      <JsonLd data={[breadcrumb([{ name: g.label, path: guidePath(g.slug) }]), faqPage(g.faq)]} />
      <PageHero eyebrow={g.eyebrow} title={g.h1} lead={g.lead}>
        <Link href={signupOpen ? "/inscription" : "/login"} className="st-btn st-btn-red">
          {signupOpen ? "Créer mon compte" : "Se connecter"}
          <ArrowRight className="h-4 w-4" aria-hidden />
        </Link>
        <Link
          href={g.allModules ? "/decouvrir/ecosysteme" : `/decouvrir/modules/${m.slug}`}
          className="st-btn st-btn-white"
        >
          {g.allModules ? "Découvrir tous les modules" : `Découvrir le module ${m.name}`}
        </Link>
      </PageHero>

      <div className="st-wrap pt-14 sm:pt-20">
        <div className="mx-auto max-w-4xl">
          <AdaptiveShot shot={g.shot} />
          <Captured />
        </div>
      </div>

      <article className="st-wrap py-16 sm:py-20">
        <div className="mx-auto max-w-3xl space-y-14">
          {g.sections.map((s) => (
            <section key={s.h2}>
              <h2 className="font-display text-[clamp(1.6rem,3.4vw,2.4rem)] font-extrabold leading-tight tracking-[-0.03em] text-fg">
                {s.h2}
              </h2>
              {s.paragraphs.map((p) => (
                <p key={p} className="mt-4 text-lead leading-relaxed text-muted">
                  {p}
                </p>
              ))}
              {s.bullets && (
                <ul className="mt-5 space-y-3">
                  {s.bullets.map((b) => (
                    <li key={b} className="flex gap-3 text-base leading-relaxed text-fg">
                      <Check className="mt-1 h-4 w-4 shrink-0" style={{ color: m.color }} aria-hidden />
                      {b}
                    </li>
                  ))}
                </ul>
              )}
              {s.shot && (
                <div className="mt-8">
                  <AdaptiveShot shot={s.shot} />
                </div>
              )}
            </section>
          ))}
          <p className="rounded-sheet border border-border bg-surface p-6 text-body leading-relaxed text-muted shadow-xs">
            Tout le détail, avec les captures de l&apos;application&nbsp;:{" "}
            <Link
              href={g.allModules ? "/decouvrir/ecosysteme" : `/decouvrir/modules/${m.slug}`}
              className="st-link font-semibold"
            >
              {g.allModules ? "tous les modules" : `module ${m.name}`}
              <ArrowRight className="h-4 w-4" aria-hidden />
            </Link>
          </p>
        </div>
      </article>

      <section className="border-y border-border bg-bg py-20 sm:py-24">
        <div className="st-wrap">
          <h2 className="text-center font-display text-[clamp(1.6rem,3.4vw,2.4rem)] font-extrabold tracking-[-0.03em]">
            Questions fréquentes
          </h2>
          <div className="mt-10">
            <FaqList items={g.faq} />
          </div>
        </div>
      </section>

      <nav aria-label="Autres solutions" className="st-wrap py-20">
        <p className="text-center text-xs font-semibold uppercase tracking-[0.16em] text-muted">
          Autres solutions ALTAIR
        </p>
        <ul className="mx-auto mt-6 flex max-w-5xl flex-wrap justify-center gap-3">
          {others.map((o) => (
            <li key={o.slug} className="st-voisin">
              <Link
                href={guidePath(o.slug)}
                className="group flex items-center justify-between rounded-2xl border border-border bg-surface p-5 font-display font-semibold text-fg shadow-xs hover:shadow-pop"
              >
                {o.label}
                <ArrowRight className="h-4 w-4 text-muted transition-transform group-hover:translate-x-1" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <FinalCta signupOpen={signupOpen} />
    </>
  );
}
