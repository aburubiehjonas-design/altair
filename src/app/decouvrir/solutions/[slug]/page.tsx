import type { Metadata } from "next";
import { shotOg } from "@/lib/site/shots";
import { notFound } from "next/navigation";
import { ArrowRight, Check } from "lucide-react";
import { SiteLink as Link } from "@/components/site/link";
import { JsonLd } from "@/components/site/json-ld";
import { FinalCta, PageHero } from "@/components/site/parts";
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
  const m = moduleBySlug(g.module)!;
  return {
    title: g.metaTitle,
    description: g.metaDescription,
    alternates: { canonical: guidePath(g.slug) },
    openGraph: {
      type: "article",
      title: `${g.metaTitle} · ALTAIR`,
      description: g.metaDescription,
      url: guidePath(g.slug),
      images: [shotOg(m.shots.desktop.src, m.shots.desktop.alt)],
    },
  };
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
          {signupOpen ? "Commencer gratuitement" : "Se connecter"}
          <ArrowRight className="h-4 w-4" aria-hidden />
        </Link>
        <Link href={`/decouvrir/modules/${m.slug}`} className="st-btn st-btn-white">
          Découvrir le module {m.name}
        </Link>
      </PageHero>

      <article className="st-wrap py-20 sm:py-28">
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
            </section>
          ))}
          <p className="rounded-sheet border border-border bg-surface p-6 text-body leading-relaxed text-muted shadow-xs">
            Tout le détail, avec les captures de l&apos;application :{" "}
            <Link href={`/decouvrir/modules/${m.slug}`} className="st-link font-semibold">
              module {m.name}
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
        <ul className="mx-auto mt-6 grid max-w-5xl gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {others.map((o) => (
            <li key={o.slug}>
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
