import type { Metadata } from "next";
import { SiteLink as Link } from "@/components/site/link";
import { ArrowRight, Check, ExternalLink, Minus } from "lucide-react";
import { FinalCta, PageHero, SectionHead, delay } from "@/components/site/parts";
import { StackCompare } from "@/components/site/scenes";
import { CATEGORIES, NOT_REPLACED, PRICES_CHECKED_LABEL, UNIT_LABEL } from "@/lib/site/competitors";
import { formatEuros } from "@/lib/site/savings";
import { siteSignupOpen } from "@/lib/site/signup";

export const metadata: Metadata = {
  title: "Comparateur : ALTAIR face aux logiciels de restauration",
  description:
    "Prix publics de Combo, Skello, Traqfood, BackResto, Octopus HACCP, Melba, Yokitup, Koust, et Guest Suite, vérifiés et sourcés, comparés à ALTAIR : 0 €.",
  alternates: { canonical: "/decouvrir/comparateur" },
};

export default async function ComparePage() {
  const signupOpen = await siteSignupOpen();
  return (
    <>
      <PageHero
        eyebrow="Comparateur de logiciels"
        title={
          <>
            Pourquoi payer dix logiciels <span className="st-grad">quand un seul peut tout réunir ?</span>
          </>
        }
        lead={`Des prix publics, relevés le ${PRICES_CHECKED_LABEL}, avec leur source. Un éditeur qui ne publie pas ses prix est écrit « sur devis ». Aucun chiffre n'est inventé.`}
      >
        <Link href="/decouvrir/calculateur" className="st-btn st-btn-red">
          Calculer mes économies
          <ArrowRight className="h-4 w-4" aria-hidden />
        </Link>
      </PageHero>

      <section className="st-wrap py-24 sm:py-28">
        <StackCompare />
      </section>

      <section className="border-y border-border bg-bg py-24 sm:py-32">
        <div className="st-wrap">
          <SectionHead eyebrow="Besoin par besoin" title="Ce qu'ALTAIR couvre, et face à quoi." />
          <div className="mt-14 space-y-5">
            {CATEGORIES.map((c) => (
              <article key={c.id} className="st-card overflow-hidden" data-reveal>
                <div className="grid gap-0 lg:grid-cols-[1fr_1.25fr]">
                  <div className="p-6 sm:p-8">
                    <h2 className="font-display text-2xl font-bold tracking-[-0.02em]">{c.label}</h2>
                    <p className="mt-4 flex gap-3 text-body leading-relaxed">
                      <Check className="mt-1 h-4 w-4 shrink-0 text-success" aria-hidden />
                      <span>
                        <b className="font-semibold">Avec ALTAIR ({c.altair}) :</b> {c.covered}
                      </span>
                    </p>
                    <p className="mt-3 flex gap-3 text-body leading-relaxed text-muted">
                      <Minus className="mt-1 h-4 w-4 shrink-0" aria-hidden />
                      <span>
                        <b className="font-semibold text-fg">À savoir :</b> {c.notCovered}
                      </span>
                    </p>
                    <Link href={`/decouvrir/modules/${c.moduleSlug}`} className="st-link mt-6">
                      Voir le module
                      <ArrowRight className="h-4 w-4" aria-hidden />
                    </Link>
                  </div>
                  <div
                    className="overflow-x-auto border-t border-border bg-surface-2/40 lg:border-l lg:border-t-0"
                    tabIndex={0}
                    role="region"
                    aria-label={`Prix publics : ${c.label}`}
                  >
                    <table className="w-full min-w-[460px] text-left text-sm">
                      <caption className="sr-only">Prix publics des logiciels de {c.label.toLowerCase()}</caption>
                      <thead>
                        <tr className="text-xs uppercase tracking-[0.1em] text-muted">
                          <th scope="col" className="px-6 py-4 font-semibold">
                            Logiciel
                          </th>
                          <th scope="col" className="px-3 py-4 text-right font-semibold">
                            Prix public mensuel
                          </th>
                          <th scope="col" className="px-6 py-4 font-semibold">
                            Source
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {c.refs.map((r) => (
                          <tr key={r.id} className="border-t border-border align-top">
                            <th scope="row" className="px-6 py-3.5 font-normal">
                              <span className="font-semibold">{r.vendor}</span>{" "}
                              <span className="text-muted">{r.offer}</span>
                              <span className="mt-0.5 block text-xs leading-snug text-muted">{r.conditions}</span>
                            </th>
                            <td className="num whitespace-nowrap px-3 py-3.5 text-right font-bold">
                              {r.cents === null ? (
                                <span className="font-semibold text-muted">Sur devis</span>
                              ) : (
                                <>
                                  {formatEuros(r.cents)}
                                  {r.tax === "HT" ? " HT" : ""}
                                  <span className="block text-xs font-normal text-muted">{UNIT_LABEL[r.unit]}</span>
                                </>
                              )}
                            </td>
                            <td className="px-6 py-3.5">
                              <a
                                href={r.source}
                                target="_blank"
                                rel="noopener noreferrer nofollow"
                                className="inline-flex items-center gap-1 text-xs font-medium text-accent underline-offset-2 hover:underline"
                              >
                                {r.secondary ? "Comparateur" : "Site de l'éditeur"}
                                <ExternalLink className="h-3 w-3" aria-hidden />
                              </a>
                            </td>
                          </tr>
                        ))}
                        <tr className="border-t-2 border-border-strong bg-surface">
                          <th scope="row" className="px-6 py-4 font-display text-base font-bold text-accent">
                            ALTAIR
                          </th>
                          <td className="num px-3 py-4 text-right font-display text-xl font-extrabold">0&nbsp;€</td>
                          <td className="px-6 py-4 text-xs text-muted">Sans abonnement</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="st-wrap py-24 sm:py-32">
        <SectionHead
          eyebrow="En toute franchise"
          title="Ce qu'ALTAIR ne remplace pas aujourd'hui."
          lead="Nous ne prétendons pas remplacer un logiciel dont nous ne couvrons pas les fonctions. Ces besoins ne sont comptés dans aucune économie."
        />
        <ul className="mx-auto mt-12 grid max-w-5xl gap-3 sm:grid-cols-2">
          {NOT_REPLACED.map((n, i) => (
            <li
              key={n.label}
              className="rounded-3xl border border-border bg-surface p-6"
              data-reveal
              style={delay((i % 2) * 90)}
            >
              <p className="flex flex-wrap items-center gap-2 font-display text-lg font-bold tracking-[-0.02em]">
                {n.label}
                <span className="st-soon">{n.status === "bientot" ? "Bientôt" : "Hors champ"}</span>
              </p>
              <p className="mt-1 text-xs text-muted">{n.examples}</p>
              <p className="mt-3 text-sm leading-relaxed text-muted">{n.note}</p>
            </li>
          ))}
        </ul>
      </section>

      <section className="border-t border-border bg-bg py-16">
        <div className="st-wrap mx-auto max-w-3xl text-sm leading-relaxed text-muted">
          <h2 className="font-display text-lg font-bold text-fg">Notre méthode</h2>
          <p className="mt-3">
            Chaque prix vient d&apos;une page publique, consultée le {PRICES_CHECKED_LABEL} : la page de tarifs de
            l&apos;éditeur quand elle existe, sinon un comparateur qui cite ses relevés. Les prix « à partir de » sont
            repris tels quels, hors options, matériel, frais de mise en service et remises. Les éditeurs changent
            souvent leurs offres : seul leur site fait foi. Les marques citées appartiennent à leurs propriétaires et ne
            sont mentionnées qu&apos;à titre de comparaison.
          </p>
        </div>
      </section>
      <FinalCta signupOpen={signupOpen} />
    </>
  );
}
