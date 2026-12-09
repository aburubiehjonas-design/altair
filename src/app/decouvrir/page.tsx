import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, BadgeCheck, Banknote, CalendarRange, ChefHat, CircleCheck, FileSearch, Link2, LineChart, Lock, MessageSquareQuote, PackageSearch, ShieldCheck, Sparkles, Star, Users, type LucideIcon } from "lucide-react";
import { AltairWordmark } from "@/components/brand/logo";
import { ProductPreview } from "@/components/site/product-preview";
import { buttonClass } from "@/components/ui/primitives";
import { signupAvailability } from "@/lib/services/signup";
import { CURRENT_RELEASE } from "@/lib/releases";
import { ALTAIR_COPYRIGHT, ALTAIR_ORIGIN } from "@/components/brand/origin";

export const metadata: Metadata = {
  title: "ALTAIR — Le système d'exploitation de votre restaurant",
  description: "Planning, ventes, achats, stocks, hygiène et rentabilité de votre restaurant dans un seul outil, relié à vos logiciels. Tout voir. Tout comprendre. Tout anticiper.",
};

const FEATURES: { icon: LucideIcon; title: string; text: string; wide?: boolean }[] = [
  { icon: LineChart, title: "Rentabilité au jour le jour", text: "Chiffre d'affaires, marge, coût matière et coût du personnel : votre bénéfice estimé chaque jour, avant et après impôt, avec la comparaison aux années précédentes.", wide: true },
  { icon: CalendarRange, title: "Planning et pointage", text: "Semaine construite en quelques minutes, alertes de la convention HCR, pointage sur borne ou téléphone." },
  { icon: ChefHat, title: "Fiches techniques", text: "Le coût de chaque plat suit vos factures d'achat. Vous voyez la marge réelle de chaque assiette vendue." },
  { icon: PackageSearch, title: "Achats et stocks", text: "Commandes, réceptions, inventaires, pertes et seuils d'alerte. Les prix se mettent à jour d'eux-mêmes." },
  { icon: ShieldCheck, title: "HACCP sans papier", text: "Températures, traçabilité, nettoyage et huiles sur tablette. Le dossier de contrôle est toujours prêt.", },
  { icon: Users, title: "Équipe", text: "Recrutement, contrats, signature en ligne, formations et entretiens : le dossier de chaque salarié au même endroit." },
  { icon: Star, title: "Clients et réputation", text: "Réservations, plan de salle, avis clients et réseaux sociaux suivis depuis le même écran." },
];

const STEPS = [
  { icon: Link2, title: "Reliez vos comptes", text: "Comptabilité, caisse, messagerie : vous connectez vos outils une fois, ALTAIR s'occupe du reste." },
  { icon: Sparkles, title: "ALTAIR relie et calcule", text: "Les factures alimentent les fiches techniques, les ventes alimentent la marge, le planning alimente le coût du personnel." },
  { icon: CircleCheck, title: "Vous décidez", text: "Chaque matin, l'essentiel est sous vos yeux : ce qui va bien, ce qui dérape, ce qu'il faut faire aujourd'hui." },
];

const PROOFS = [
  { icon: FileSearch, title: "Chaque chiffre s'explique", text: "Source, formule, période et fiabilité sont affichées sous chaque indicateur. Une donnée absente est écrite « Donnée manquante », jamais remplacée par un zéro." },
  { icon: Banknote, title: "Vos outils officiels restent officiels", text: "Votre comptabilité reste chez votre expert-comptable et dans votre logiciel comptable. ALTAIR lit, relie et explique : une estimation n'est jamais présentée comme un résultat comptable." },
  { icon: Lock, title: "Vos données sont protégées", text: "Double authentification, droits par rôle et par établissement, journal de toutes les modifications, accès chiffrés." },
];

export default async function SitePage() {
  const signupOpen = (await signupAvailability()).open;
  const primary = signupOpen ? { href: "/inscription", label: "Créer mon compte" } : { href: "/login", label: "Se connecter" };
  return (
    <div className="site-smooth min-h-dvh overflow-x-clip bg-bg text-fg">
      {/* En-tête et accroche sur l'encre marine */}
      <div className="ink relative bg-side">
        <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(55%_60%_at_78%_8%,var(--ink-glow),transparent_70%),radial-gradient(40%_50%_at_8%_70%,rgb(242_179_76/0.13),transparent_70%)]" />
        <div aria-hidden className="grain-grid pointer-events-none absolute inset-0 opacity-50" />
        <header className="relative mx-auto flex h-16 max-w-[1200px] items-center gap-6 px-5 sm:px-8">
          <Link href="/decouvrir" aria-label="ALTAIR, accueil"><AltairWordmark /></Link>
          <nav aria-label="Sections" className="ml-6 hidden items-center gap-1 text-sm font-medium text-fg/80 md:flex">
            <a href="#fonctionnalites" className="rounded-full px-3 py-1.5 hover:bg-surface-2 hover:text-fg">Fonctionnalités</a>
            <a href="#methode" className="rounded-full px-3 py-1.5 hover:bg-surface-2 hover:text-fg">Comment ça marche</a>
            <a href="#confiance" className="rounded-full px-3 py-1.5 hover:bg-surface-2 hover:text-fg">Confiance</a>
          </nav>
          <div className="ml-auto flex items-center gap-2">
            {signupOpen && <Link href="/login" className="hidden h-9 items-center rounded-full px-3.5 text-sm font-semibold text-fg/85 hover:bg-surface-2 hover:text-fg sm:inline-flex">Se connecter</Link>}
            <Link href={primary.href} className="inline-flex h-9 items-center gap-1.5 rounded-full bg-white px-4 text-sm font-semibold text-[#1d1a1b] shadow-xs hover:bg-white/90">{primary.label}</Link>
          </div>
        </header>
        <section className="relative mx-auto max-w-[1200px] px-5 pb-40 pt-14 text-center sm:px-8 sm:pb-56 sm:pt-20">
          <p className="page-enter mx-auto inline-flex items-center gap-2 rounded-full border border-border bg-surface-2 px-3.5 py-1.5 text-xs font-medium text-fg/85">
            <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-aube" />Le système d&apos;exploitation du restaurant
          </p>
          <h1 className="page-enter mx-auto mt-6 max-w-4xl text-[42px] font-extrabold leading-[1.02] tracking-[-0.04em] sm:text-[68px]">
            Tout voir. Tout comprendre. <span className="font-serif font-normal tracking-[-0.02em] text-aube">Tout anticiper.</span>
          </h1>
          <p className="page-enter mx-auto mt-6 max-w-2xl text-base leading-relaxed text-muted sm:text-lg">
            ALTAIR réunit le planning, les ventes, les achats, l&apos;hygiène et la rentabilité de votre restaurant dans un seul outil, relié à vos logiciels. Moins de papier, moins de ressaisie, des décisions plus sûres.
          </p>
          <div className="page-enter mt-9 flex flex-wrap items-center justify-center gap-3">
            <Link href={primary.href} className={buttonClass() + " !h-12 !rounded-full !px-6 !text-[15px]"}>{primary.label}<ArrowRight className="h-4 w-4" aria-hidden /></Link>
            <a href="#fonctionnalites" className="inline-flex h-12 items-center rounded-full border border-border-strong px-6 text-[15px] font-semibold text-fg hover:bg-surface-2">Découvrir ALTAIR</a>
          </div>
          <ul className="mt-8 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-[13px] text-muted">
            {["Fonctionne sur ordinateur, tablette et téléphone", "S'installe comme une application", "Rien à installer sur vos postes"].map((t) => (
              <li key={t} className="inline-flex items-center gap-1.5"><BadgeCheck className="h-4 w-4 text-accent" aria-hidden />{t}</li>
            ))}
          </ul>
        </section>
      </div>

      <main>
        <section aria-label="Aperçu du logiciel" className="relative mx-auto -mt-32 max-w-[1080px] px-5 sm:-mt-44 sm:px-8">
          <ProductPreview />
        </section>

        <section id="fonctionnalites" className="mx-auto max-w-[1200px] scroll-mt-8 px-5 py-20 sm:px-8 sm:py-28">
          <div className="mx-auto max-w-2xl text-center">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Fonctionnalités</p>
            <h2 className="mt-3 text-3xl font-extrabold tracking-[-0.03em] sm:text-[44px] sm:leading-[1.05]">Tout votre restaurant, <span className="font-serif font-normal">au même endroit.</span></h2>
            <p className="mt-4 text-base leading-relaxed text-muted">Chaque module parle aux autres : une facture reçue met à jour le coût d&apos;un plat, une vente met à jour la marge, un planning met à jour le coût du personnel.</p>
          </div>
          <ul className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {FEATURES.map((f) => (
              <li key={f.title} className={`lift rounded-[20px] border border-border bg-surface p-6 shadow-xs ${f.wide ? "lg:col-span-2" : ""}`}>
                <span aria-hidden className="grid h-11 w-11 place-items-center rounded-[14px] bg-accent-soft text-accent"><f.icon className="h-5 w-5" /></span>
                <h3 className="mt-5 font-display text-lg font-bold tracking-[-0.02em]">{f.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-muted">{f.text}</p>
              </li>
            ))}
          </ul>
        </section>

        <section id="methode" className="scroll-mt-8 border-y border-border bg-surface">
          <div className="mx-auto max-w-[1200px] px-5 py-20 sm:px-8 sm:py-24">
            <div className="max-w-2xl">
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Comment ça marche</p>
              <h2 className="mt-3 text-3xl font-extrabold tracking-[-0.03em] sm:text-[40px] sm:leading-[1.08]">Vous reliez vos comptes. <span className="font-serif font-normal">ALTAIR fait le reste.</span></h2>
            </div>
            <ol className="mt-12 grid gap-8 md:grid-cols-3">
              {STEPS.map((s, i) => (
                <li key={s.title} className="relative">
                  <p className="font-serif text-6xl leading-none text-border-strong" aria-hidden>{i + 1}</p>
                  <h3 className="mt-4 flex items-center gap-2 font-display text-lg font-bold tracking-[-0.02em]"><s.icon className="h-5 w-5 text-accent" aria-hidden />{s.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-muted">{s.text}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section id="confiance" className="mx-auto max-w-[1200px] scroll-mt-8 px-5 py-20 sm:px-8 sm:py-28">
          <div className="grid gap-12 lg:grid-cols-[1fr_1.4fr] lg:gap-16">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Confiance</p>
              <h2 className="mt-3 text-3xl font-extrabold tracking-[-0.03em] sm:text-[40px] sm:leading-[1.08]">Des chiffres que vous pouvez <span className="font-serif font-normal">vérifier.</span></h2>
              <p className="mt-4 text-base leading-relaxed text-muted">Un tableau de bord n&apos;a de valeur que si l&apos;on peut s&apos;y fier. ALTAIR montre toujours d&apos;où vient un chiffre et à quel point il est fiable.</p>
              {/* Pas de témoignage inventé : des cas d'usage présentés comme des exemples fictifs. De vrais avis de clients les remplaceront (même emplacement). */}
              <div className="mt-8" data-placeholder="temoignages">
                <p className="flex items-center gap-2 text-sm font-semibold"><MessageSquareQuote className="h-4 w-4 text-accent" aria-hidden />Exemples d&apos;usage <span className="rounded-full bg-surface-3 px-2 py-0.5 text-[11px] font-semibold leading-4 text-muted">exemples fictifs</span></p>
                <ul className="mt-4 space-y-3">
                  {[
                    ["Une brasserie de 80 couverts", "Le matin, le gérant ouvre un seul écran : ventes de la veille, coût des marchandises, heures planifiées et alertes du jour."],
                    ["Un bistrot de quartier", "Les relevés de température, le nettoyage et les réceptions se font sur une tablette en cuisine, sans classeur papier."],
                    ["Un groupe de trois établissements", "Le dirigeant compare ses restaurants sur les mêmes indicateurs et voit d'où vient chaque chiffre."],
                  ].map(([who, what]) => (
                    <li key={who} className="rounded-[var(--radius-card)] border border-border bg-surface p-4 shadow-xs">
                      <p className="font-display text-[15px] font-bold tracking-[-0.01em]">{who}</p>
                      <p className="mt-1 text-sm leading-relaxed text-muted">{what}</p>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
            <ul className="space-y-4">
              {PROOFS.map((p) => (
                <li key={p.title} className="flex gap-5 rounded-[20px] border border-border bg-surface p-6 shadow-xs">
                  <span aria-hidden className="grid h-11 w-11 shrink-0 place-items-center rounded-[14px] bg-accent-soft text-accent"><p.icon className="h-5 w-5" /></span>
                  <div><h3 className="font-display text-lg font-bold tracking-[-0.02em]">{p.title}</h3><p className="mt-1.5 text-sm leading-relaxed text-muted">{p.text}</p></div>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className="mx-auto max-w-[1200px] px-5 pb-20 sm:px-8 sm:pb-28">
          <div className="ink relative overflow-hidden rounded-[28px] bg-side px-6 py-14 text-center shadow-float sm:px-12 sm:py-20">
            <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(50%_90%_at_50%_0%,var(--ink-glow),transparent_70%)]" />
            <h2 className="relative mx-auto max-w-2xl text-3xl font-extrabold tracking-[-0.03em] sm:text-[44px] sm:leading-[1.05]">Prêt à piloter votre restaurant <span className="font-serif font-normal text-aube">autrement ?</span></h2>
            <p className="relative mx-auto mt-4 max-w-xl text-base leading-relaxed text-muted">{signupOpen ? "Créez votre compte, reliez vos outils et retrouvez tout votre établissement dans un seul écran." : "Connectez-vous pour retrouver tout votre établissement dans un seul écran."}</p>
            <div className="relative mt-8 flex flex-wrap justify-center gap-3">
              <Link href={primary.href} className={buttonClass() + " !h-12 !rounded-full !px-6 !text-[15px]"}>{primary.label}<ArrowRight className="h-4 w-4" aria-hidden /></Link>
              {signupOpen && <Link href="/login" className="inline-flex h-12 items-center rounded-full border border-border-strong px-6 text-[15px] font-semibold text-fg hover:bg-surface-2">J&apos;ai déjà un compte</Link>}
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-border">
        <div className="mx-auto flex max-w-[1200px] flex-col gap-8 px-5 py-10 sm:px-8 md:flex-row md:items-start md:justify-between">
          <div>
            <AltairWordmark />
            <p className="mt-4 font-serif text-lg text-muted">Tout voir. Tout comprendre. Tout anticiper.</p>
            <p className="mt-3 max-w-sm text-sm text-muted" data-brand-origin>{ALTAIR_ORIGIN}</p>
          </div>
          <nav aria-label="Pied de page" className="grid grid-cols-2 gap-x-12 gap-y-2 text-sm">
            <a href="#fonctionnalites" className="text-muted hover:text-fg">Fonctionnalités</a>
            <Link href="/login" className="text-muted hover:text-fg">Se connecter</Link>
            <a href="#methode" className="text-muted hover:text-fg">Comment ça marche</a>
            {signupOpen ? <Link href="/inscription" className="text-muted hover:text-fg">Créer un compte</Link> : <span />}
            <Link href="/cgu" className="text-muted hover:text-fg">Conditions d&apos;utilisation</Link>
            <Link href="/confidentialite" className="text-muted hover:text-fg">Confidentialité</Link>
          </nav>
        </div>
        <p className="mx-auto max-w-[1200px] border-t border-border px-5 py-5 text-xs text-muted sm:px-8">{ALTAIR_COPYRIGHT} · version {CURRENT_RELEASE.version}</p>
      </footer>
    </div>
  );
}
