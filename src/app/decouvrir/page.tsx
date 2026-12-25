import type { Metadata } from "next";
import { sitePageMeta } from "@/lib/site/social";
import { ClearAfterLogout } from "@/components/site/clear-after-logout";
import { SiteLink as Link } from "@/components/site/link";
import { ArrowRight, HeartHandshake, MonitorSmartphone, PlayCircle, RefreshCw, ShieldCheck } from "lucide-react";
import { StoreAppsPanel, StoreBadges } from "@/components/site/stores";
import { storesSentence } from "@/lib/site/stores";
import { ModuleExplorer, RoleExplorer } from "@/components/site/explorers";
import { explorerModules, roleModules } from "@/lib/site/explorer-data";
import { SiteIcon } from "@/components/site/icons";
import { AdaptiveShot, Captured, DeviceTrio, FinalCta, SectionHead, delay } from "@/components/site/parts";
import { ControlCenter, EcosystemOrbit, FaqList } from "@/components/site/scenes";
import { COMING_SOON, HOME_FAQ, IALTAIR, MODULES, SECURITY } from "@/lib/site/catalog";
import { siteSignupOpen } from "@/lib/site/signup";
import { siteLaunchPlaces } from "@/lib/site/launch";
import { LaunchPlaces, PriceCards } from "@/components/site/pricing";
import { frShown } from "@/lib/site/typo";

export const metadata: Metadata = sitePageMeta({
  title: "ALTAIR, logiciel de restaurant tout-en-un : HACCP, planning",
  description:
    "Logiciel de restaurant : HACCP, planning, pointeuse, commandes, stocks, fiches techniques, avis Google et finances, sur ordinateur, tablette et téléphone.",
  path: "/",
  absolute: true,
});

/** Accueil du site public (affiché sur « / » pour un visiteur sans session, cf. src/proxy.ts). */
export default async function SiteHome() {
  const [signupOpen, places] = await Promise.all([siteSignupOpen(), siteLaunchPlaces()]);
  const start = signupOpen
    ? { href: "/inscription", label: "Créer mon compte" }
    : { href: "/login", label: "Se connecter" };
  const haccp = MODULES[0]!;
  return (
    <>
      <ClearAfterLogout />
      {/* L'introduction animée (voile marine + logo, 1,7 s) a été retirée en v0.566 : elle masquait l'accueil à chaque visite. */}
      {/* 1. Accroche */}
      <section className="ink st-night pb-10 pt-28 sm:pt-32">
        <div aria-hidden className="st-aurora" />
        <div aria-hidden className="st-stars" />
        <div aria-hidden className="st-gridlines" />
        <div className="st-wrap text-center">
          {/* Audit 60 métiers A-18 (v0.556) : le haut de l'accueil est visible sans attendre le script (pas d'apparition). */}
          <p className="st-glass mx-auto inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-meta font-medium text-white/85">
            <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-ko-light" />
            Le système d&apos;exploitation de la restauration
          </p>
          <h1 className="st-display mx-auto mt-7 max-w-6xl uppercase">
            Tout votre restaurant.
            <br />
            Un seul système.
            <br />
            <span className="st-grad">Zéro papier.</span>
          </h1>
          <p className="st-lead mx-auto mt-7 max-w-2xl">
            Découvrez ALTAIR, l&apos;écosystème qui réunit l&apos;hygiène, les équipes, les achats, les papiers, la
            communication et les finances de vos établissements dans une seule plateforme, pour tous les restaurants.
          </p>
          <div className="mt-9 flex flex-wrap items-center justify-center gap-3">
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
            {/* SV-11 (v0.586) : deux liens secondaires au lieu de trois (« Découvrir ALTAIR » doublait les fonctionnalités). */}
            <Link href="/decouvrir/ecosysteme" className="st-link !text-white/80 hover:!text-white">
              Explorer les fonctionnalités
              <ArrowRight className="h-4 w-4" aria-hidden />
            </Link>
          </div>
          <div data-reveal style={delay(460)}>
            <StoreBadges tone="dark" className="mt-8" />
          </div>
          <EcosystemOrbit />
        </div>
        <div className="st-wrap mt-14 pb-24 sm:pb-32">
          <DeviceTrio
            desktop={haccp.shots.desktop}
            tablet={MODULES[1]?.shots.tablet}
            phone={haccp.shots.phone}
            eager
            priority={false}
          />
        </div>
      </section>
      <div className="bg-canvas pt-6">
        <Captured />
      </div>

      {/* 2. Philosophie */}
      <section className="st-wrap py-16 sm:py-24">
        <p className="mx-auto max-w-5xl text-center font-display text-[clamp(1.9rem,5vw,4rem)] font-extrabold leading-[1.05] tracking-[-0.04em]">
          <span data-reveal className="block">
            Un seul écosystème.
          </span>
          <span data-reveal style={delay(140)} className="block text-muted">
            Une seule interface.
          </span>
          <span data-reveal style={delay(280)} className="block text-fg/50">
            Une seule connexion.
          </span>
          <span data-reveal style={delay(420)} className="st-grad-navy block">
            Zéro double saisie.
          </span>
        </p>
        <ul className="st-bloc st-icones mx-auto mt-16 grid max-w-5xl gap-4 sm:grid-cols-3">
          {[
            {
              icon: HeartHandshake,
              t: "Pensé pour l'entraide",
              d: "ALTAIR est né dans un restaurant, pour que chaque établissement, même le plus petit, ait les outils d'un grand groupe.",
            },
            {
              icon: RefreshCw,
              t: "Mis à jour chaque semaine",
              d: "ALTAIR s'améliore en continu. Chaque nouveau module et chaque mise à jour arrivent dans votre compte, sans rien réinstaller.",
            },
            {
              icon: MonitorSmartphone,
              t: "Partout avec vous",
              d: `Ordinateur, tablette, téléphone\u00a0: rien d'obligatoire à installer, et une application par module. ${storesSentence()}.`,
            },
          ].map((x, i) => (
            <li key={x.t} className="st-card st-spot st-tilt p-7" data-reveal style={delay(i * 120)}>
              <span className="grid h-12 w-12 place-items-center rounded-2xl bg-accent-soft text-accent">
                <x.icon className="h-5 w-5" aria-hidden />
              </span>
              <h2 className="mt-5 font-display text-xl font-bold tracking-[-0.02em]">{x.t}</h2>
              <p className="mt-2 text-body leading-relaxed text-muted">{x.d}</p>
            </li>
          ))}
        </ul>
      </section>

      {/* 3. L'écosystème, module par module */}
      <section id="ecosysteme" className="scroll-mt-20 border-y border-border bg-bg py-16 sm:py-20">
        <div className="st-wrap">
          <SectionHead
            eyebrow="L'écosystème"
            title={
              <>
                Tout ce dont vous avez besoin. <span className="st-grad-navy">Au même endroit.</span>
              </>
            }
            lead="Chaque module est un vrai logiciel, avec son tableau de bord et son application. Ils partagent vos établissements, votre équipe et vos produits."
          />
          <div className="mt-10" data-reveal>
            <ModuleExplorer modules={explorerModules()} />
          </div>
          <div className="mt-10 rounded-sheet border border-dashed border-border-strong p-6 sm:p-8" data-reveal>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="font-display text-xl font-bold tracking-[-0.02em]">
                Et ce n&apos;est que le début <span className="st-soon ml-1 align-middle">Bientôt</span>
              </p>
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
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      {/* 4. Tarifs et offre de lancement (décision du porteur du 21/12/2026) */}
      <section id="tarifs" className="st-wrap scroll-mt-20 py-16 sm:py-20" data-home-tarifs>
        <SectionHead
          eyebrow="Tarifs"
          title="Un prix simple."
          lead="Tous les modules, par restaurant et par mois. Vous essayez d'abord, gratuitement."
        />
        <div className="mt-10">
          <LaunchPlaces places={places} />
        </div>
        <div className="mt-4">
          <PriceCards signupOpen={signupOpen} />
        </div>
        <div className="mt-8 text-center">
          <Link href="/decouvrir/tarifs" className="st-link">
            Toutes les questions sur le prix
            <ArrowRight className="h-4 w-4" aria-hidden />
          </Link>
        </div>
      </section>

      {/* 6. Les applications */}
      <section className="st-wrap border-t border-border py-16 sm:py-20">
        <SectionHead
          eyebrow="Les applications"
          title="Une icône par métier, sur chaque écran."
          lead="Chaque module s'installe comme une application sur le téléphone ou la tablette. La tablette de la cuisine s'ouvre sur l'HACCP, celle de l'entrée sur la pointeuse."
        />
        <p className="mt-6 text-center text-sm text-muted">Incluses avec chaque module.</p>
        <StoreAppsPanel />
      </section>

      {/* 7. Par métier */}
      <section className="border-y border-border bg-bg py-16 sm:py-20">
        <div className="st-wrap">
          <SectionHead
            eyebrow="Pour chaque métier"
            title="Quel est votre métier ?"
            lead="Choisissez-le : ALTAIR vous montre ce qu'il change dans votre journée."
          />
          <div className="mt-10" data-reveal>
            <RoleExplorer compact modules={roleModules()} />
          </div>
        </div>
      </section>

      {/* 8. IA.LTAIR (v0.948) : la question et sa vraie réponse, capturées dans l'application. */}
      <section className="st-wrap py-16 sm:py-20" data-home-ialtair>
        <SectionHead
          eyebrow="IA.LTAIR"
          title="Posez la question. Lisez la réponse."
          lead="Écrivez comme vous parlez. ALTAIR calcule la réponse avec vos données et montre d'où vient chaque chiffre."
        />
        <ul className="mx-auto mt-8 flex max-w-4xl flex-wrap justify-center gap-2.5" data-reveal>
          {IALTAIR.questions.map((q) => (
            <li key={q} className="rounded-full border border-border bg-surface px-4 py-2 text-sm font-medium">
              «&nbsp;{q}&nbsp;»
            </li>
          ))}
        </ul>
        <div className="mx-auto mt-10 max-w-5xl" data-reveal>
          <AdaptiveShot shot={IALTAIR.shot} />
        </div>
        <Captured />
        <p className="mx-auto mt-6 max-w-2xl text-center text-body leading-relaxed text-muted">
          Vos chiffres ne partent vers aucun service d&apos;intelligence artificielle. IA.LTAIR ne modifie,
          n&apos;envoie et ne paie jamais rien, et vous dit quand une donnée manque.
        </p>
        <p className="mt-5 text-center">
          <Link href="/decouvrir/ia-ltair" className="st-link">
            Tout ce que vous pouvez demander
            <ArrowRight className="h-4 w-4" aria-hidden />
          </Link>
        </p>
      </section>

      {/* 9. Groupes */}
      <section className="ink st-night py-16 sm:py-20">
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
          <div className="mt-10">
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

      {/* 10. Démonstration. Audit total v0.700 AX-12 (v0.706, accord de Jonas le 21/12 « raccourcir l'accueil du site ») :
          le bac à sable complet vit sur /decouvrir/demonstration ; l'accueil garde l'invitation et le bouton. */}
      <section className="st-wrap py-16 sm:py-20">
        <SectionHead
          eyebrow="La démonstration"
          title={
            <>
              <span className="whitespace-nowrap">N&apos;écoutez pas.</span> Essayez.
            </>
          }
          lead="Relevez une température, posez un shift, passez une commande. Sans compte, avec des données fictives."
        />
        <div className="mt-8 text-center">
          <Link href="/decouvrir/demonstration" className="st-btn st-btn-navy" data-home-demo>
            Essayer la démonstration
            <ArrowRight className="h-4 w-4" aria-hidden />
          </Link>
        </div>
      </section>

      {/* 11. Confiance */}
      <section className="border-y border-border bg-bg py-16 sm:py-20">
        <div className="st-wrap">
          <SectionHead
            eyebrow="Confiance"
            title="Vos données restent les vôtres."
            lead="Ce qui suit décrit ce qui est réellement en place. Aucune certification n'est revendiquée."
          />
          <ul className="st-bloc st-icones mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {SECURITY.slice(0, 4).map((s, i) => (
              <li key={s.title} className="st-card st-spot p-6" data-reveal style={delay(i * 90)}>
                <span className="grid h-11 w-11 place-items-center rounded-2xl bg-accent-soft text-accent">
                  <SiteIcon name={s.icon} className="h-5 w-5" />
                </span>
                <h3 className="mt-4 font-display text-lg font-bold tracking-[-0.02em]">{s.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-muted">{frShown(s.text)}</p>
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

      {/* 12. Questions */}
      <section className="st-wrap py-16 sm:py-20">
        <SectionHead eyebrow="Questions fréquentes" title="Les questions que l'on nous pose." />
        <div className="mt-10" data-reveal>
          <FaqList items={HOME_FAQ} />
        </div>
        <div className="mt-8 flex flex-wrap justify-center gap-x-8 gap-y-3">
          <Link href="/decouvrir/faq" className="st-link">
            Toutes les questions
            <ArrowRight className="h-4 w-4" aria-hidden />
          </Link>
        </div>
      </section>

      <FinalCta signupOpen={signupOpen} />
    </>
  );
}
