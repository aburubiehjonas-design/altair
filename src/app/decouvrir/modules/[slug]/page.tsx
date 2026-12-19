import type { Metadata } from "next";
import { shotOg } from "@/lib/site/shots";
import { SiteLink as Link } from "@/components/site/link";
import { notFound } from "next/navigation";
import { ArrowRight, Check, X } from "lucide-react";
import { SiteIcon } from "@/components/site/icons";
import { Browser, Captured, DeviceTrio, FinalCta, SectionHead, delay } from "@/components/site/parts";
import { MODULES, moduleBySlug } from "@/lib/site/catalog";
import { PRICES_CHECKED_LABEL, UNIT_LABEL, categoryById } from "@/lib/site/competitors";
import { formatEuros } from "@/lib/site/savings";
import { siteSignupOpen } from "@/lib/site/signup";
import { JsonLd } from "@/components/site/json-ld";
import { GUIDES, guidePath } from "@/lib/site/guides";
import { APP_ID, breadcrumb } from "@/lib/site/schema";
import { siteUrl } from "@/lib/site/url";

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const m = moduleBySlug((await params).slug);
  if (!m) return {};
  return {
    title: m.seoTitle,
    description: m.seoDescription,
    alternates: { canonical: `/decouvrir/modules/${m.slug}` },
    openGraph: {
      title: `${m.name} · ALTAIR`,
      description: m.seoDescription,
      images: [shotOg(m.shots.desktop.src, m.shots.desktop.alt)],
    },
  };
}

/** Page produit d'un module en service : présentation, captures réelles, fonctions, cas concrets, logiciels comparables. */
export default async function ModulePage({ params }: Props) {
  const m = moduleBySlug((await params).slug);
  if (!m) notFound();
  const signupOpen = await siteSignupOpen();
  const cats = m.replaces.map((id) => categoryById(id)!).filter(Boolean);
  const others = MODULES.filter((x) => x.slug !== m.slug);
  const guides = GUIDES.filter((g) => g.module === m.slug);
  const path = `/decouvrir/modules/${m.slug}`;
  const feature = {
    "@context": "https://schema.org",
    "@type": "WebPage",
    name: m.seoTitle,
    description: m.intro,
    url: `${siteUrl()}${path}`,
    inLanguage: "fr-FR",
    about: { "@id": APP_ID() },
    primaryImageOfPage: `${siteUrl()}${m.shots.desktop.src}`,
  };
  return (
    <>
      <JsonLd data={[breadcrumb([{ name: m.name, path }]), feature]} />
      <section className="ink st-night pb-10 pt-36 sm:pt-44">
        <div aria-hidden className="st-aurora" />
        <div aria-hidden className="st-stars" />
        <div aria-hidden className="st-gridlines" />
        <div className="st-wrap text-center">
          <p className="st-chip st-glass mx-auto w-fit" style={{ "--c": m.color } as React.CSSProperties} data-reveal>
            <b>
              <SiteIcon name={m.icon} className="h-3.5 w-3.5" />
            </b>
            {m.name}
          </p>
          <h1
            className="st-display mx-auto mt-6 max-w-5xl !text-[clamp(2.5rem,7vw,5.6rem)]"
            data-reveal
            style={delay(80)}
          >
            {m.tagline}
          </h1>
          <p className="st-lead mx-auto mt-6 max-w-2xl" data-reveal style={delay(160)}>
            {m.intro}
          </p>
          <div className="mt-9 flex flex-wrap justify-center gap-3" data-reveal style={delay(240)}>
            <Link href={signupOpen ? "/inscription" : "/login"} className="st-btn st-btn-red">
              {signupOpen ? "Commencer gratuitement" : "Se connecter"}
              <ArrowRight className="h-4 w-4" aria-hidden />
            </Link>
            <Link href="/decouvrir/demonstration" className="st-btn st-btn-white">
              Essayer la démonstration
            </Link>
          </div>
        </div>
        <div className="st-wrap mt-16 pb-24 sm:pb-32">
          <DeviceTrio desktop={m.shots.desktop} tablet={m.shots.tablet} phone={m.shots.phone} eager />
        </div>
      </section>
      <div className="bg-canvas pt-6">
        <Captured />
      </div>

      <section className="st-wrap py-24 sm:py-32">
        <div className="grid gap-12 lg:grid-cols-[1fr_1.2fr] lg:items-center">
          <div>
            <p className="st-eyebrow" data-reveal>
              Avant ALTAIR
            </p>
            <h2 className="st-h2 mt-4 !text-[clamp(1.9rem,4vw,3.2rem)]" data-reveal style={delay(80)}>
              {m.title}
            </h2>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <ul className="space-y-3 rounded-sheet border border-border bg-surface-2/60 p-6" data-reveal="left">
              <li className="text-xs font-semibold uppercase tracking-[0.14em] text-muted">Ce qui vous pèse</li>
              {m.problems.map((p) => (
                <li key={p} className="flex gap-3 text-body leading-snug">
                  <X className="mt-0.5 h-4 w-4 shrink-0 text-danger" aria-hidden />
                  {p}
                </li>
              ))}
            </ul>
            <ul
              className="space-y-3 rounded-sheet p-6 text-white shadow-pop"
              style={{ background: m.color }}
              data-reveal="right"
            >
              <li className="text-xs font-semibold uppercase tracking-[0.14em] text-white/70">Avec ALTAIR</li>
              {m.benefits.map((b) => (
                <li key={b} className="flex gap-3 text-body font-medium leading-snug">
                  <Check className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                  {b}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      <section className="border-y border-border bg-bg py-24 sm:py-32">
        <div className="st-wrap">
          <SectionHead
            eyebrow="Fonctionnalités"
            title={`Tout ce que fait ${m.name}.`}
            lead="Chaque fonction ci-dessous est en service aujourd'hui."
          />
          <ul className="mt-14 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {m.features.map((f, i) => (
              <li key={f.title} className="st-card st-spot st-tilt p-6" data-reveal style={delay((i % 3) * 90)}>
                <span className="num font-display text-sm font-bold" style={{ color: m.color }}>
                  {String(i + 1).padStart(2, "0")}
                </span>
                <h3 className="mt-3 font-display text-lg font-bold tracking-[-0.02em]">{f.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-muted">{f.text}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {m.shots.extra.length > 0 && (
        <section className="st-wrap space-y-24 py-24 sm:space-y-32 sm:py-32">
          {m.shots.extra.map((s, i) => (
            <div
              key={s.src}
              className={`grid items-center gap-10 ${i % 2 ? "lg:grid-cols-[1.7fr_1fr] lg:[&>*:first-child]:order-2" : "lg:grid-cols-[1fr_1.7fr]"}`}
            >
              <div data-reveal={i % 2 ? "right" : "left"}>
                <p className="st-eyebrow">Dans l&apos;application</p>
                <p className="st-h3 mt-3 font-display">{s.alt}.</p>
              </div>
              <div className="relative" data-reveal="scale">
                <div
                  aria-hidden
                  className="absolute -inset-6 -z-10 rounded-4xl opacity-70 blur-3xl"
                  style={{ background: m.soft }}
                />
                <Browser shot={s} />
              </div>
            </div>
          ))}
          <Captured />
        </section>
      )}

      {m.moments && (
        <section className="py-24 sm:py-32">
          <div className="st-wrap">
            <SectionHead eyebrow="Sur le terrain" title="Pensé pour les vraies journées d'une cuisine." />
            <ul className="mt-14 grid gap-4 sm:grid-cols-2">
              {m.moments.map((x, i) => (
                <li
                  key={x.title}
                  className="rounded-sheet border border-border bg-surface p-7 shadow-xs"
                  data-reveal
                  style={delay(i * 100)}
                >
                  <h3 className="font-display text-xl font-bold text-fg">{x.title}</h3>
                  <p className="mt-2 text-body leading-relaxed text-muted">{x.text}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}

      <section className="ink st-night py-24 sm:py-32">
        <div aria-hidden className="st-aurora" />
        <div aria-hidden className="st-stars" />
        <div className="st-wrap">
          <SectionHead eyebrow="Au quotidien" title="Concrètement, dans votre restaurant." />
          <ol className="mt-14 grid gap-4 md:grid-cols-3">
            {m.useCases.map((u, i) => (
              <li key={u.who} className="st-glass st-spot rounded-sheet p-7" data-reveal style={delay(i * 120)}>
                <p className="font-display text-5xl font-extrabold text-white/20" aria-hidden>
                  {i + 1}
                </p>
                <h3 className="mt-3 font-display text-xl font-bold">{u.who}</h3>
                <p className="mt-2 text-body leading-relaxed text-white/70">{u.text}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {cats.length > 0 && (
        <section className="st-wrap py-24 sm:py-32">
          <SectionHead
            eyebrow="Ce que cela vous évite"
            title="Les logiciels comparables, et leurs prix publics."
            lead={`Prix relevés le ${PRICES_CHECKED_LABEL}. ALTAIR couvre les fonctions décrites sur cette page, pas la totalité de chaque logiciel.`}
          />
          <div className="mt-12 grid gap-5 lg:grid-cols-2">
            {cats.map((c) => (
              <div key={c.id} className="st-card p-6 sm:p-8" data-reveal>
                <h3 className="font-display text-xl font-bold tracking-[-0.02em]">{c.label}</h3>
                <ul className="mt-5 divide-y divide-border">
                  {c.refs.map((r) => (
                    <li key={r.id} className="flex items-baseline justify-between gap-4 py-3">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold">
                          {r.vendor} <span className="font-normal text-muted">{r.offer}</span>
                        </p>
                        <p className="text-xs text-muted">{r.conditions}</p>
                      </div>
                      <p className="num shrink-0 text-right text-sm font-bold">
                        {r.cents === null ? (
                          "Sur devis"
                        ) : (
                          <>
                            {formatEuros(r.cents)}
                            <span className="block text-xs font-normal text-muted">/ mois {UNIT_LABEL[r.unit]}</span>
                          </>
                        )}
                      </p>
                    </li>
                  ))}
                  <li className="flex items-baseline justify-between gap-4 py-3">
                    <p className="font-display text-base font-bold" style={{ color: m.color }}>
                      ALTAIR · {c.altair}
                    </p>
                    <p className="font-display text-2xl font-extrabold">0&nbsp;€</p>
                  </li>
                </ul>
                <p className="mt-4 text-xs leading-relaxed text-muted">
                  <b className="font-semibold text-fg">À savoir :</b> {c.notCovered}
                </p>
              </div>
            ))}
          </div>
          <div className="mt-8 flex flex-wrap justify-center gap-x-8 gap-y-3">
            <Link href="/decouvrir/comparateur" className="st-link">
              Comparateur complet et sources
              <ArrowRight className="h-4 w-4" aria-hidden />
            </Link>
            <Link href="/decouvrir/calculateur" className="st-link">
              Calculer mes économies
              <ArrowRight className="h-4 w-4" aria-hidden />
            </Link>
          </div>
        </section>
      )}

      {guides.length > 0 && (
        <nav aria-label="Pour aller plus loin" className="st-wrap py-16">
          <p className="text-center text-xs font-semibold uppercase tracking-[0.16em] text-muted">
            Pour aller plus loin
          </p>
          <ul className="mx-auto mt-6 flex max-w-4xl flex-wrap justify-center gap-3">
            {guides.map((g) => (
              <li key={g.slug}>
                <Link
                  href={guidePath(g.slug)}
                  className="st-link rounded-full border border-border bg-surface px-5 py-3 font-semibold shadow-xs"
                >
                  {g.label}
                  <ArrowRight className="h-4 w-4" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      )}

      <section className="border-t border-border bg-bg py-20">
        <div className="st-wrap">
          <p className="text-center font-display text-2xl font-bold tracking-[-0.02em]">Continuer la visite</p>
          <ul className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {others.map((o) => (
              <li key={o.slug}>
                <Link
                  href={`/decouvrir/modules/${o.slug}`}
                  className="st-card st-spot st-tilt flex h-full items-center gap-4 p-5"
                >
                  <span
                    className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl text-white"
                    style={{ background: o.color }}
                  >
                    <SiteIcon name={o.icon} className="h-5 w-5" />
                  </span>
                  <span>
                    <span className="block font-display font-bold">{o.name}</span>
                    <span className="block text-meta text-muted">{o.tagline}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </section>
      <FinalCta signupOpen={signupOpen} />
    </>
  );
}
