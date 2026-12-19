import type { Metadata } from "next";
import { shotOg } from "@/lib/site/shots";
import { notFound } from "next/navigation";
import { ArrowRight, Check, ExternalLink, Minus } from "lucide-react";
import { SiteLink as Link } from "@/components/site/link";
import { JsonLd } from "@/components/site/json-ld";
import { FinalCta, PageHero } from "@/components/site/parts";
import { FaqList } from "@/components/site/scenes";
import { moduleBySlug } from "@/lib/site/catalog";
import { ALTERNATIVES, ALT_CHECKED_LABEL, alternativeBySlug, alternativePath } from "@/lib/site/alternatives";
import { breadcrumb, faqPage } from "@/lib/site/schema";
import { siteSignupOpen } from "@/lib/site/signup";

type Props = { params: Promise<{ slug: string }> };

export const dynamicParams = false;
export const generateStaticParams = () => ALTERNATIVES.map((a) => ({ slug: a.slug }));

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const a = alternativeBySlug((await params).slug);
  if (!a) return {};
  const m = moduleBySlug(a.module)!;
  return {
    title: a.metaTitle,
    description: a.metaDescription,
    alternates: { canonical: alternativePath(a.slug) },
    openGraph: {
      type: "article",
      title: `${a.metaTitle} · ALTAIR`,
      description: a.metaDescription,
      url: alternativePath(a.slug),
      images: [shotOg(m.shots.desktop.src, m.shots.desktop.alt)],
    },
  };
}

const H2 = "font-display text-[clamp(1.6rem,3.4vw,2.4rem)] font-extrabold leading-tight tracking-[-0.03em] text-fg";

/** Page « Alternative gratuite à … » (v0.377) : comparaison factuelle, sourcée et datée, sans dénigrement. */
export default async function AlternativePage({ params }: Props) {
  const a = alternativeBySlug((await params).slug);
  if (!a) notFound();
  const m = moduleBySlug(a.module)!;
  const signupOpen = await siteSignupOpen();
  const others = ALTERNATIVES.filter((x) => x.slug !== a.slug);
  return (
    <>
      <JsonLd
        data={[
          breadcrumb([
            { name: "Alternatives gratuites", path: "/decouvrir/alternatives" },
            { name: a.label, path: alternativePath(a.slug) },
          ]),
          faqPage(a.faq),
        ]}
      />
      <PageHero eyebrow={a.label} title={a.h1} lead={a.lead}>
        <Link href={signupOpen ? "/inscription" : "/login"} className="st-btn st-btn-red">
          {signupOpen ? "Commencer gratuitement" : "Se connecter"}
          <ArrowRight className="h-4 w-4" aria-hidden />
        </Link>
        <Link href={`/decouvrir/modules/${m.slug}`} className="st-btn st-btn-white">
          Découvrir le module {m.name}
        </Link>
      </PageHero>

      <article className="st-wrap py-20 sm:py-28">
        <div className="mx-auto max-w-4xl space-y-14">
          <section>
            <h2 className={H2}>{a.vendor} et ALTAIR, besoin par besoin</h2>
            <p className="mt-4 text-lead leading-relaxed text-muted">
              {a.whatItIs} ALTAIR est un logiciel de gestion de restaurant gratuit, sans abonnement ni carte bancaire,
              imaginé par un restaurateur.
            </p>
            <div
              className="mt-8 overflow-x-auto rounded-sheet border border-border bg-surface shadow-xs"
              tabIndex={0}
              role="region"
              aria-label={`Comparaison entre ${a.vendor} et ALTAIR`}
            >
              <table className="w-full min-w-[620px] text-left text-sm">
                <caption className="sr-only">Comparaison entre {a.vendor} et ALTAIR</caption>
                <thead>
                  <tr className="text-xs uppercase tracking-[0.1em] text-muted">
                    <th scope="col" className="px-6 py-4 font-semibold">
                      Besoin
                    </th>
                    <th scope="col" className="px-4 py-4 font-semibold text-accent">
                      ALTAIR
                    </th>
                    <th scope="col" className="px-6 py-4 font-semibold">
                      {a.vendor}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {a.rows.map((r) => (
                    <tr key={r.need} className="border-t border-border align-top">
                      <th scope="row" className="px-6 py-4 font-semibold text-fg">
                        {r.need}
                      </th>
                      <td className="px-4 py-4 leading-relaxed text-fg">{r.altair}</td>
                      <td className="px-6 py-4 leading-relaxed text-muted">{r.them}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-3 text-xs leading-relaxed text-muted">
              Informations sur {a.vendor} relevées le {ALT_CHECKED_LABEL} :{" "}
              {a.sources.map((s, i) => (
                <span key={s.url}>
                  {i > 0 && ", "}
                  <a
                    href={s.url}
                    target="_blank"
                    rel="noopener noreferrer nofollow"
                    className="inline-flex items-center gap-1 font-medium text-accent underline-offset-2 hover:underline"
                  >
                    {s.label}
                    <ExternalLink className="h-3 w-3" aria-hidden />
                  </a>
                </span>
              ))}
              . Prix publics hors options, matériel et remises ; seul le site de l&apos;éditeur fait foi.
            </p>
          </section>

          <section>
            <h2 className={H2}>Ce que {a.vendor} propose et qu&apos;ALTAIR ne fait pas</h2>
            <p className="mt-4 text-lead leading-relaxed text-muted">
              En toute franchise, pour que vous choisissiez en connaissance de cause :
            </p>
            <ul className="mt-5 space-y-3">
              {a.theyDo.map((t) => (
                <li key={t} className="flex gap-3 text-base leading-relaxed text-fg">
                  <Minus className="mt-1 h-4 w-4 shrink-0 text-muted" aria-hidden />
                  {t}
                </li>
              ))}
            </ul>
          </section>

          <section>
            <h2 className={H2}>Et dans le même compte ALTAIR, gratuitement</h2>
            <ul className="mt-5 space-y-3">
              {a.plus.map((t) => (
                <li key={t} className="flex gap-3 text-base leading-relaxed text-fg">
                  <Check className="mt-1 h-4 w-4 shrink-0" style={{ color: m.color }} aria-hidden />
                  {t}
                </li>
              ))}
            </ul>
          </section>

          <section>
            <h2 className={H2}>Passer à ALTAIR sans rien casser</h2>
            <ul className="mt-5 space-y-3">
              {[
                "Créez votre compte gratuit et choisissez seulement les modules dont vous avez besoin.",
                `Utilisez ALTAIR en parallèle de ${a.vendor} le temps de vérifier qu'il vous convient.`,
                "Résiliez votre abonnement actuel quand vous êtes prêt : ALTAIR, lui, n'a rien à résilier.",
              ].map((t) => (
                <li key={t} className="flex gap-3 text-base leading-relaxed text-fg">
                  <Check className="mt-1 h-4 w-4 shrink-0" style={{ color: m.color }} aria-hidden />
                  {t}
                </li>
              ))}
            </ul>
          </section>

          <p className="text-xs leading-relaxed text-muted">
            {a.vendor} est une marque de son propriétaire, citée uniquement à titre de comparaison. ALTAIR n&apos;est ni
            affilié à {a.vendor}, ni son partenaire.
          </p>
        </div>
      </article>

      <section className="border-y border-border bg-bg py-20 sm:py-24">
        <div className="st-wrap">
          <h2 className="text-center font-display text-[clamp(1.6rem,3.4vw,2.4rem)] font-extrabold tracking-[-0.03em]">
            Questions fréquentes
          </h2>
          <div className="mt-10">
            <FaqList items={a.faq} />
          </div>
        </div>
      </section>

      <nav aria-label="Autres alternatives" className="st-wrap py-20">
        <p className="text-center text-xs font-semibold uppercase tracking-[0.16em] text-muted">
          Autres alternatives gratuites
        </p>
        <ul className="mx-auto mt-6 grid max-w-5xl gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {others.map((o) => (
            <li key={o.slug}>
              <Link
                href={alternativePath(o.slug)}
                className="group flex items-center justify-between rounded-2xl border border-border bg-surface p-5 font-display font-semibold text-fg shadow-xs hover:shadow-pop"
              >
                {o.label}
                <ArrowRight className="h-4 w-4 text-muted transition-transform group-hover:translate-x-1" aria-hidden />
              </Link>
            </li>
          ))}
          <li>
            <Link
              href="/decouvrir/comparateur"
              className="group flex items-center justify-between rounded-2xl border border-border bg-surface p-5 font-display font-semibold text-fg shadow-xs hover:shadow-pop"
            >
              Tous les prix comparés
              <ArrowRight className="h-4 w-4 text-muted transition-transform group-hover:translate-x-1" aria-hidden />
            </Link>
          </li>
        </ul>
      </nav>
      <FinalCta signupOpen={signupOpen} />
    </>
  );
}
