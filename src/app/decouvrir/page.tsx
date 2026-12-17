import { Img } from "@/components/ui/img";
import type { Metadata } from "next";
import { SiteLink as Link } from "@/components/site/link";
import {
  ArrowRight,
  Calculator,
  HeartHandshake,
  MonitorSmartphone,
  PlayCircle,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { DemoSandbox } from "@/components/site/demo";
import { StoreAppsPanel, StoreBadges } from "@/components/site/stores";
import { storesSentence } from "@/lib/site/stores";
import { ModuleExplorer, RoleExplorer } from "@/components/site/explorers";
import { SiteIcon } from "@/components/site/icons";
import { Captured, DeviceTrio, FinalCta, SectionHead, delay } from "@/components/site/parts";
import { ControlCenter, EcosystemOrbit, FaqList, StackCompare, ZeroForever } from "@/components/site/scenes";
import { APPS, COMING_SOON, FAQ, MODULES, SECURITY } from "@/lib/site/catalog";
import { siteSignupOpen } from "@/lib/site/signup";

export const metadata: Metadata = {
  title: { absolute: "ALTAIR, logiciel de restaurant gratuit : HACCP, planning, pointeuse, achats" },
  description:
    "ALTAIR est un logiciel de gestion de restaurant gratuit, à vie : HACCP, planning, pointeuse, commandes fournisseurs, inventaires, fiches techniques et affichage, sur ordinateur, tablette et téléphone.",
  alternates: { canonical: "/" },
};

/** Accueil du site public (affiché sur « / » pour un visiteur sans session, cf. src/proxy.ts). */
export default async function SiteHome() {
  const signupOpen = await siteSignupOpen();
  const start = signupOpen
    ? { href: "/inscription", label: "Commencer gratuitement" }
    : { href: "/login", label: "Se connecter" };
  const haccp = MODULES[0]!;
  return (
    <>
      {/* Introduction : le logo, une onde, puis le site. */}
      <div className="st-intro" aria-hidden>
        <span className="st-intro-ring" />
        <Img src="/brand/altair-mark.svg" alt="" width={120} height={111} className="h-28 w-28" />
      </div>

      {/* 1. Accroche */}
      <section className="ink st-night pb-10 pt-28 sm:pt-32">
        <div aria-hidden className="st-aurora" />
        <div aria-hidden className="st-stars" />
        <div aria-hidden className="st-gridlines" />
        <div className="st-wrap text-center">
          <p
            className="st-glass mx-auto inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-meta font-medium text-white/85"
            data-reveal
          >
            <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-ko-light" />
            Le système d&apos;exploitation de la restauration
          </p>
          <h1 className="st-display mx-auto mt-7 max-w-6xl uppercase" data-reveal style={delay(100)}>
            Tout votre restaurant.
            <br />
            Un seul système.
            <br />
            <span className="st-grad">0&nbsp;€. À vie.</span>
          </h1>
          <p className="st-lead mx-auto mt-7 max-w-2xl" data-reveal style={delay(220)}>
            Découvrez ALTAIR, l&apos;écosystème qui réunit l&apos;hygiène, les équipes, les achats et la communication
            de vos établissements dans une seule plateforme. Gratuite, pour tous les restaurants, pour toujours.
          </p>
          <div className="mt-9 flex flex-wrap items-center justify-center gap-3" data-reveal style={delay(320)}>
            <Link href={start.href} className="st-btn st-btn-red">
              {start.label}
              <ArrowRight className="h-4 w-4" aria-hidden />
            </Link>
            <Link href="/decouvrir/demonstration" className="st-btn st-btn-white">
              <PlayCircle className="h-4 w-4" aria-hidden />
              Découvrir la démonstration
            </Link>
          </div>
          <div
            className="mt-5 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-sm font-medium"
            data-reveal
            style={delay(400)}
          >
            <a href="#ecosysteme" className="st-link !text-white/80 hover:!text-white">
              Découvrir ALTAIR
              <ArrowRight className="h-4 w-4" aria-hidden />
            </a>
            <Link href="/decouvrir/ecosysteme" className="st-link !text-white/80 hover:!text-white">
              Explorer les fonctionnalités
              <ArrowRight className="h-4 w-4" aria-hidden />
            </Link>
            <Link href="/decouvrir/calculateur" className="st-link !text-white/80 hover:!text-white">
              Calculer mes économies
              <ArrowRight className="h-4 w-4" aria-hidden />
            </Link>
          </div>
          <div data-reveal style={delay(460)}>
            <StoreBadges tone="dark" className="mt-8" />
          </div>
          <EcosystemOrbit />
        </div>
        <div className="st-wrap mt-14 pb-24 sm:pb-32">
          <DeviceTrio desktop={haccp.shots.desktop} tablet={MODULES[1]?.shots.tablet} phone={haccp.shots.phone} eager />
        </div>
      </section>
      <div className="bg-canvas pt-6">
        <Captured />
      </div>

      {/* 2. Philosophie */}
      <section className="st-wrap py-24 sm:py-36">
        <p className="mx-auto max-w-5xl text-center font-display text-[clamp(1.9rem,5vw,4rem)] font-extrabold leading-[1.05] tracking-[-0.04em]">
          <span data-reveal className="block">
            Un seul écosystème.
          </span>
          <span data-reveal style={delay(140)} className="block text-fg/55">
            Une seule interface.
          </span>
          <span data-reveal style={delay(280)} className="block text-fg/30">
            Une seule connexion.
          </span>
          <span data-reveal style={delay(420)} className="st-grad-navy block">
            Zéro abonnement.
          </span>
        </p>
        <ul className="mx-auto mt-16 grid max-w-5xl gap-4 sm:grid-cols-3">
          {[
            {
              icon: HeartHandshake,
              t: "Pensé pour l'entraide",
              d: "ALTAIR est né dans un restaurant, pour que chaque établissement, même le plus petit, ait les outils que d'autres paient chaque mois.",
            },
            {
              icon: RefreshCw,
              t: "Mis à jour chaque semaine",
              d: "ALTAIR s'améliore en continu. Chaque nouveau module et chaque mise à jour arrivent dans votre compte, sans rien payer.",
            },
            {
              icon: MonitorSmartphone,
              t: "Partout avec vous",
              d: `Ordinateur, tablette, téléphone : rien d'obligatoire à installer, et une application par module. ${storesSentence()}.`,
            },
          ].map((x, i) => (
            <li key={x.t} className="st-card st-spot st-tilt p-7" data-reveal style={delay(i * 120)}>
              <span className="grid h-12 w-12 place-items-center rounded-2xl bg-accent-soft text-accent">
                <x.icon className="h-5 w-5" aria-hidden />
              </span>
              <h3 className="mt-5 font-display text-xl font-bold tracking-[-0.02em]">{x.t}</h3>
              <p className="mt-2 text-body leading-relaxed text-muted">{x.d}</p>
            </li>
          ))}
        </ul>
      </section>

      {/* 3. L'écosystème, module par module */}
      <section id="ecosysteme" className="scroll-mt-20 border-y border-border bg-bg py-24 sm:py-32">
        <div className="st-wrap">
          <SectionHead
            eyebrow="L'écosystème"
            title={
              <>
                Tout ce dont vous avez besoin. <span className="st-grad-navy">Rien à payer.</span>
              </>
            }
            lead="Chaque module est un vrai logiciel, avec son tableau de bord et son application. Ils partagent vos établissements, votre équipe et vos produits."
          />
          <div className="mt-12" data-reveal>
            <ModuleExplorer />
          </div>
          <div className="mt-16 rounded-sheet border border-dashed border-border-strong p-6 sm:p-8" data-reveal>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="font-display text-xl font-bold tracking-[-0.02em]">Et ce n&apos;est que le début</p>
              <Link href="/decouvrir/ecosysteme" className="st-link">
                Voir tout l&apos;écosystème
                <ArrowRight className="h-4 w-4" aria-hidden />
              </Link>
            </div>
            <ul className="mt-5 flex flex-wrap gap-2.5">
              {COMING_SOON.map((c) => (
                <li
                  key={c.name}
                  className="inline-flex items-center gap-2 rounded-full border border-border bg-surface px-3.5 py-2 text-sm font-medium"
                >
                  {c.name}
                  <span className="st-soon">Bientôt</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      {/* 4. Pourquoi payer autant de logiciels ? */}
      <section className="st-wrap py-24 sm:py-32">
        <SectionHead
          eyebrow="La comparaison"
          title="Pourquoi continuer à payer autant de logiciels ?"
          lead="Un abonnement pour le planning, un autre pour l'hygiène, un troisième pour les commandes. Additionnés, ils pèsent lourd. ALTAIR les réunit, et ne facture rien."
        />
        <div className="mt-14">
          <StackCompare />
        </div>
      </section>

      {/* 5. 0 € à vie */}
      <ZeroForever />

      {/* 6. Les applications */}
      <section className="st-wrap py-24 sm:py-32">
        <SectionHead
          eyebrow="Les applications"
          title="Une icône par métier, sur chaque écran."
          lead="Chaque module s'installe comme une application sur le téléphone ou la tablette. La tablette de la cuisine s'ouvre sur l'HACCP, celle de l'entrée sur la pointeuse."
        />
        <ul className="mx-auto mt-14 grid max-w-5xl grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
          {APPS.map((a, i) => (
            <li key={a.name} className="st-card st-tilt p-5 text-center" data-reveal="scale" style={delay(i * 90)}>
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
        <p className="mt-6 text-center text-sm text-muted">Incluses pour tous les membres.</p>
        <StoreAppsPanel />
      </section>

      {/* 7. Par métier */}
      <section className="border-y border-border bg-bg py-24 sm:py-32">
        <div className="st-wrap">
          <SectionHead
            eyebrow="Pour chaque métier"
            title="Quel est votre métier ?"
            lead="Choisissez-le : ALTAIR vous montre ce qu'il change dans votre journée."
          />
          <div className="mt-14" data-reveal>
            <RoleExplorer compact />
          </div>
        </div>
      </section>

      {/* 8. Groupes */}
      <section className="ink st-night py-24 sm:py-32">
        <div aria-hidden className="st-aurora" />
        <div aria-hidden className="st-stars" />
        <div className="st-wrap">
          <SectionHead
            eyebrow="Groupes de restauration"
            title={
              <>
                La puissance d&apos;un groupe. <span className="st-grad">Accessible à tous.</span>
              </>
            }
            lead="Plusieurs sociétés, plusieurs établissements, une seule connexion. Chaque site garde ses tablettes, son équipe et ses fournisseurs ; vous gardez la vue d'ensemble."
          />
          <div className="mt-12">
            <ControlCenter />
          </div>
          <div className="mt-8 text-center">
            <Link href="/decouvrir/groupes" className="st-btn st-btn-white">
              ALTAIR pour les groupes
              <ArrowRight className="h-4 w-4" aria-hidden />
            </Link>
          </div>
        </div>
      </section>

      {/* 9. Démonstration */}
      <section className="st-wrap py-24 sm:py-32">
        <SectionHead
          eyebrow="La démonstration"
          title="N'écoutez pas. Essayez."
          lead="Relevez une température, posez un shift, passez une commande. Sans compte, avec des données fictives."
        />
        <div className="mt-14" data-reveal="scale">
          <DemoSandbox />
        </div>
      </section>

      {/* 10. Confiance */}
      <section className="border-y border-border bg-bg py-24 sm:py-32">
        <div className="st-wrap">
          <SectionHead
            eyebrow="Confiance"
            title="Vos données restent les vôtres."
            lead="Ce qui suit décrit ce qui est réellement en place. Aucune certification n'est revendiquée."
          />
          <ul className="mt-14 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {SECURITY.slice(0, 4).map((s, i) => (
              <li key={s.title} className="st-card st-spot p-6" data-reveal style={delay(i * 90)}>
                <span className="grid h-11 w-11 place-items-center rounded-2xl bg-accent-soft text-accent">
                  <SiteIcon name={s.icon} className="h-5 w-5" />
                </span>
                <h3 className="mt-4 font-display text-lg font-bold tracking-[-0.02em]">{s.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-muted">{s.text}</p>
              </li>
            ))}
          </ul>
          <div className="mt-8 text-center">
            <Link href="/decouvrir/securite" className="st-link">
              <ShieldCheck className="h-4 w-4" aria-hidden />
              Toute la sécurité d&apos;ALTAIR
              <ArrowRight className="h-4 w-4" aria-hidden />
            </Link>
          </div>
        </div>
      </section>

      {/* 11. Questions */}
      <section className="st-wrap py-24 sm:py-32">
        <SectionHead
          eyebrow="Questions fréquentes"
          title="Comment une plateforme aussi complète peut-elle être gratuite ?"
        />
        <div className="mt-12" data-reveal>
          <FaqList items={FAQ.slice(0, 5)} />
        </div>
        <div className="mt-8 flex flex-wrap justify-center gap-x-8 gap-y-3">
          <Link href="/decouvrir/faq" className="st-link">
            Toutes les questions
            <ArrowRight className="h-4 w-4" aria-hidden />
          </Link>
          <Link href="/decouvrir/calculateur" className="st-link">
            <Calculator className="h-4 w-4" aria-hidden />
            Calculer mes économies
            <ArrowRight className="h-4 w-4" aria-hidden />
          </Link>
        </div>
      </section>

      <FinalCta signupOpen={signupOpen} />
    </>
  );
}
