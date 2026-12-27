import { fr, frShown } from "@/lib/site/typo";
import { Img } from "@/components/ui/img";
import type { Metadata } from "next";
import { sitePageMeta } from "@/lib/site/social";
import { SiteLink as Link } from "@/components/site/link";
import { ArrowRight } from "lucide-react";
import { SiteIcon } from "@/components/site/icons";
import { AdaptiveShot, Captured, FinalCta, PageHero, SectionHead, delay } from "@/components/site/parts";
import { APPS, COMING_SOON, MODULES } from "@/lib/site/catalog";
import { siteSignupOpen } from "@/lib/site/signup";

export const metadata: Metadata = sitePageMeta({
  title: "L'écosystème ALTAIR : tous les modules",
  description:
    "HACCP, RH & Planning, Achats, Marketing, Finance, Administratif, multi-établissements : tous les modules d'ALTAIR, et ceux qui arrivent bientôt.",
  path: "/decouvrir/ecosysteme",
});

/** Assez de fonctions pour situer le module ; sa page les décrit toutes. */
const SHOWN = 6;

export default async function EcosystemPage() {
  const signupOpen = await siteSignupOpen();
  return (
    <>
      <PageHero
        eyebrow="L'écosystème"
        title={
          <>
            Tout votre restaurant. <span className="st-grad">Dans un seul univers.</span>
          </>
        }
        lead="Des modules qui se suffisent à eux-mêmes et qui travaillent ensemble : la commande devient une réception à contrôler, le planning devient une feuille de pointage, l'équipe est la même partout."
      >
        <Link href={signupOpen ? "/inscription" : "/login"} className="st-btn st-btn-red">
          {signupOpen ? "Créer mon compte" : "Se connecter"}
        </Link>
        <Link href="/decouvrir/demonstration" className="st-btn st-btn-white">
          Essayer la démonstration
        </Link>
        <nav aria-label="Aller à un module" className="mt-6 basis-full">
          <ul className="flex flex-wrap justify-center gap-2">
            {MODULES.map((m) => (
              <li key={m.slug}>
                <a href={`#m-${m.slug}`} className="st-saut st-glass">
                  <SiteIcon name={m.icon} className="h-4 w-4" />
                  {m.name}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      </PageHero>

      <div className="st-wrap st-serre space-y-20 py-24 sm:space-y-40 sm:py-32">
        {MODULES.map((m, i) => (
          <section
            key={m.slug}
            aria-labelledby={`m-${m.slug}`}
            className={`grid items-center gap-10 ${i % 2 ? "lg:grid-cols-[1.5fr_1fr] lg:[&>*:first-child]:order-2" : "lg:grid-cols-[1fr_1.5fr]"}`}
          >
            <div data-reveal={i % 2 ? "right" : "left"}>
              <p
                className="inline-flex items-center gap-2.5 font-display text-sm font-semibold uppercase tracking-[0.14em]"
                style={{ color: m.color }}
              >
                <span className="grid h-9 w-9 place-items-center rounded-xl text-white" style={{ background: m.color }}>
                  <SiteIcon name={m.icon} className="h-4 w-4" />
                </span>
                {m.name}
              </p>
              <h2 id={`m-${m.slug}`} className="st-h2 mt-5 !text-[clamp(1.9rem,4vw,3.2rem)]">
                {frShown(m.tagline)}
              </h2>
              <p className="st-lead mt-5">{frShown(m.intro)}</p>
              <ul className="mt-6 flex flex-wrap gap-2">
                {m.features.slice(0, SHOWN).map((f) => (
                  <li
                    key={f.title}
                    className="rounded-full px-3 py-1.5 text-meta font-medium"
                    style={{ background: m.soft, color: m.color }}
                  >
                    {f.title}
                  </li>
                ))}
                {m.features.length > SHOWN && (
                  <li className="px-1 py-1.5 text-meta font-medium text-muted">
                    et {m.features.length - SHOWN} autres fonctions
                  </li>
                )}
              </ul>
              <Link href={`/decouvrir/modules/${m.slug}`} className="st-btn st-btn-navy mt-8">
                Découvrir {m.name}
                <ArrowRight className="h-4 w-4" aria-hidden />
              </Link>
            </div>
            <div className="relative" data-reveal="scale">
              <div
                aria-hidden
                className="absolute -inset-6 -z-10 rounded-4xl opacity-70 blur-3xl"
                style={{ background: m.soft }}
              />
              <div className="st-coupe">
                <AdaptiveShot shot={m.shots.desktop} eager={i === 0} />
              </div>
            </div>
          </section>
        ))}
        <Captured />
      </div>

      <section className="st-serre border-y border-border bg-bg py-24 sm:py-32">
        <div className="st-wrap">
          <SectionHead eyebrow="Comment ils se parlent" title="Un module en appelle un autre." />
          <ol className="st-bloc mx-auto mt-14 grid max-w-5xl gap-4 md:grid-cols-2">
            {[
              [
                "Achats → HACCP",
                "Une commande validée devient une livraison attendue. À l'arrivée du camion, le contrôle à réception est déjà prêt sur la tablette.",
              ],
              [
                "Planning → Pointeuse",
                "Les shifts publiés deviennent les heures attendues de la borne. L'émargement montre les écarts sans rien recopier.",
              ],
              [
                "Achats → Finance",
                "La facture Pennylane est rapprochée de la commande et de la livraison : un écart de prix ou de quantité ressort tout seul.",
              ],
              [
                "Pointeuse → Comptable",
                "Les heures pointées, les absences et les congés rejoignent l'export du mois, prêt à transmettre au cabinet.",
              ],
              [
                "HACCP et RH → Administratif",
                "Les relevés, les contrats et le registre du personnel entrent tout seuls dans le dossier de contrôle.",
              ],
              [
                "Tous les modules → Accueil",
                "Un planning à publier, un relevé en retard, un papier qui expire : ce qui reste à faire arrive sur l'accueil, et chaque ligne ouvre la bonne page.",
              ],
              [
                "Recherche → tout",
                "Tapez un nom, un montant ou une date : la fiche du salarié, la facture ou les ventes de ce jour-là s'ouvrent, quel que soit le module.",
              ],
              [
                "Réglages → tout",
                "Vos sociétés, vos établissements et vos membres sont créés une fois. Chaque module les retrouve, avec les droits que vous avez donnés.",
              ],
            ].map(([t, d], i) => (
              <li key={t} className="st-card st-spot p-7" data-reveal style={delay(i * 120)}>
                <h3 className="font-display text-xl font-bold tracking-[-0.02em]">{t}</h3>
                <p className="mt-3 text-body leading-relaxed text-muted">{fr(d ?? "")}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="st-wrap st-serre py-24 sm:py-32">
        <SectionHead
          eyebrow="Les applications"
          title="Chaque module a son icône."
          lead="Installez seulement celles dont vous avez besoin, sur téléphone ou tablette. Elles sont incluses pour tous les membres."
        />
        <ul className="mx-auto mt-14 st-applis grid max-w-5xl grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
          {APPS.map((a, i) => (
            <li
              key={a.name}
              className="st-card st-tilt px-3 py-5 text-center sm:px-5"
              data-reveal="scale"
              style={delay(i * 90)}
            >
              <Img
                src={a.icon}
                alt=""
                width={76}
                height={76}
                loading="lazy"
                className="mx-auto h-[76px] w-[76px] rounded-panel shadow-pop"
              />
              <p className="mt-4 font-display text-base font-bold">{a.name}</p>
              <p className="mt-1 text-meta leading-snug text-muted">{a.text}</p>
            </li>
          ))}
        </ul>
      </section>

      <section className="ink st-night st-serre py-24 sm:py-32">
        <div aria-hidden className="st-aurora" />
        <div aria-hidden className="st-stars" />
        <div className="st-wrap">
          <SectionHead
            eyebrow="Bientôt"
            title={
              <>
                ALTAIR grandit <span className="st-grad">chaque semaine.</span>
              </>
            }
            lead="Ces modules ne sont pas encore ouverts aux membres. Quand ils le seront, ils arriveront dans votre compte, sans rien réinstaller."
          />
          <ul className="mx-auto mt-14 grid max-w-3xl gap-3 sm:grid-cols-2">
            {COMING_SOON.map((c, i) => (
              <li key={c.name} className="st-glass rounded-3xl p-6" data-reveal style={delay((i % 2) * 90)}>
                <p className="flex items-center justify-between font-display text-lg font-semibold">
                  {c.name}
                  <span className="rounded-full border border-white/20 px-2.5 py-0.5 text-xs font-bold uppercase tracking-[0.1em] text-white/70">
                    Bientôt
                  </span>
                </p>
                <p className="mt-2 text-sm leading-relaxed text-white/60">{c.text}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>
      <FinalCta signupOpen={signupOpen} />
    </>
  );
}
