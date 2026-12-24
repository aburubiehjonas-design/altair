import type { Metadata } from "next";
import { sitePageMeta } from "@/lib/site/social";
import { notFound } from "next/navigation";
import { ArrowRight, Check } from "lucide-react";
import { shotOg } from "@/lib/site/shots";
import { SiteLink as Link } from "@/components/site/link";
import { JsonLd } from "@/components/site/json-ld";
import { AdaptiveShot, Captured, FinalCta, PageHero } from "@/components/site/parts";
import { FaqList } from "@/components/site/scenes";
import { moduleBySlug } from "@/lib/site/catalog";
import { CONSEILS, CONSEILS_HOME, conseilBySlug, conseilPath, conseilShot } from "@/lib/site/conseils";
import { article, breadcrumb, faqPage } from "@/lib/site/schema";
import { siteSignupOpen } from "@/lib/site/signup";

type Props = { params: Promise<{ slug: string }> };

export const dynamicParams = false;
export const generateStaticParams = () => CONSEILS.map((c) => ({ slug: c.slug }));

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const c = conseilBySlug((await params).slug);
  if (!c) return {};
  const m = moduleBySlug(c.module)!;
  return sitePageMeta({
    title: c.metaTitle,
    description: c.metaDescription,
    path: conseilPath(c.slug),
    type: "article",
    image: shotOg(m.shots.desktop.src, m.shots.desktop.alt),
  });
}

const MONTHS = [
  "janvier",
  "février",
  "mars",
  "avril",
  "mai",
  "juin",
  "juillet",
  "août",
  "septembre",
  "octobre",
  "novembre",
  "décembre",
];
const dayFr = (iso: string) => {
  const [y, mo, d] = iso.split("-").map(Number);
  return `${d} ${MONTHS[(mo ?? 1) - 1]} ${y}`;
};

/** Article de conseil (21/12/2026) : la règle, sa source, et le module ALTAIR qui fait le travail. */
export default async function ConseilPage({ params }: Props) {
  const c = conseilBySlug((await params).slug);
  if (!c) notFound();
  const m = moduleBySlug(c.module)!;
  const signupOpen = await siteSignupOpen();
  // Six au plus, ceux de la même rubrique d'abord : au téléphone, onze liens faisaient un écran et demi.
  const others = CONSEILS.filter((x) => x.slug !== c.slug)
    .sort((a, b) => Number(b.theme === c.theme) - Number(a.theme === c.theme))
    .slice(0, 6);
  const path = conseilPath(c.slug);
  const ecran = conseilShot(c);
  return (
    <>
      <JsonLd
        data={[
          breadcrumb([
            { name: "Conseils pratiques", path: CONSEILS_HOME },
            { name: c.label, path },
          ]),
          article({ headline: c.h1, description: c.metaDescription, path, dateModified: c.checkedOn }),
          faqPage(c.faq),
        ]}
      />
      <PageHero eyebrow="Conseils pratiques" title={c.h1} lead={c.lead} />

      <article className="st-wrap py-14 sm:py-20">
        <div className="mx-auto max-w-3xl">
          <Link href={CONSEILS_HOME} className="st-link text-sm font-semibold">
            <ArrowRight className="h-4 w-4 rotate-180" aria-hidden />
            Tous les conseils pratiques
          </Link>
        </div>
        <div className="mx-auto mt-3 max-w-3xl space-y-12">
          <p className="text-sm text-muted">
            Sources relues le {dayFr(c.checkedOn)}. Ces repères informent&nbsp;: ils ne remplacent ni les textes
            officiels ni l&apos;avis d&apos;un professionnel.
          </p>
          {c.sections.map((s) => (
            <section key={s.h2}>
              <h2 className="font-display text-[clamp(1.6rem,3.4vw,2.4rem)] font-extrabold leading-tight tracking-[-0.03em] text-fg">
                {s.h2}
              </h2>
              {s.paragraphs.map((p) => (
                <p key={p} className="mt-4 text-lead leading-relaxed text-muted">
                  {p}
                </p>
              ))}
              {s.table && (
                // Tableau plus large que le téléphone : la zone défilante se prend au clavier (axe, audit du 23/12).
                <div
                  tabIndex={0}
                  role="region"
                  aria-label={`Tableau : ${s.h2}`}
                  className="mt-6 overflow-x-auto rounded-2xl border border-border bg-surface shadow-xs focus-visible:outline-2 focus-visible:outline-accent"
                >
                  <table className="st-tableau w-full text-left text-base">
                    <thead className="bg-bg">
                      <tr>
                        {s.table.head.map((h) => (
                          <th key={h} scope="col" className="px-4 py-3 font-semibold text-fg">
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {s.table.rows.map(([a, b]) => (
                        <tr key={a} className="border-t border-border">
                          <td className="px-4 py-3 text-fg">{a}</td>
                          <td className="px-4 py-3 font-semibold text-fg sm:whitespace-nowrap">{b}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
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
          <aside aria-label="Avec ALTAIR">
            <p className="rounded-sheet border border-border bg-surface p-6 text-body leading-relaxed text-fg shadow-xs">
              {c.altair}{" "}
              <Link href={`/decouvrir/modules/${m.slug}`} className="st-link font-semibold">
                Découvrir le module {m.name}
                <ArrowRight className="h-4 w-4" aria-hidden />
              </Link>
            </p>
            {ecran && (
              <div className="mt-8">
                <AdaptiveShot shot={ecran} />
                <Captured />
              </div>
            )}
          </aside>
          <section aria-label="Sources">
            <h2 className="font-display text-xl font-bold text-fg">Sources</h2>
            <ul className="mt-3 list-disc space-y-2 pl-5 text-sm leading-relaxed text-muted">
              {c.sources.map((s) => (
                <li key={s.label}>
                  {s.url ? (
                    <a href={s.url} rel="noopener nofollow" target="_blank" className="py-1.5 underline">
                      {s.label}
                    </a>
                  ) : (
                    s.label
                  )}
                </li>
              ))}
            </ul>
          </section>
        </div>
      </article>

      <section className="border-y border-border bg-bg py-20 sm:py-24">
        <div className="st-wrap">
          <h2 className="text-center font-display text-[clamp(1.6rem,3.4vw,2.4rem)] font-extrabold tracking-[-0.03em]">
            Questions fréquentes
          </h2>
          <div className="mt-10">
            <FaqList items={c.faq} />
          </div>
        </div>
      </section>

      <nav aria-label="À lire aussi" className="st-wrap py-20">
        <p className="text-center text-xs font-semibold uppercase tracking-[0.16em] text-muted">À lire aussi</p>
        <ul className="mx-auto mt-6 flex max-w-5xl flex-wrap justify-center gap-3">
          {others.map((o) => (
            <li key={o.slug} className="st-voisin">
              <Link
                href={conseilPath(o.slug)}
                className="group flex h-full items-center justify-between gap-3 rounded-2xl border border-border bg-surface p-5 font-display font-semibold text-fg shadow-xs hover:shadow-pop"
              >
                {o.label}
                <ArrowRight
                  className="h-4 w-4 shrink-0 text-muted transition-transform group-hover:translate-x-1"
                  aria-hidden
                />
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <FinalCta signupOpen={signupOpen} />
    </>
  );
}
