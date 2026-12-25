import { fr } from "@/lib/site/typo";
import type { Metadata } from "next";
import { sitePageMeta } from "@/lib/site/social";
import { shotOg } from "@/lib/site/shots";
import { SiteLink as Link } from "@/components/site/link";
import { ArrowRight } from "lucide-react";
import { AdaptiveShot, Captured, FinalCta, SectionHead, delay } from "@/components/site/parts";
import { ControlCenter } from "@/components/site/scenes";
import { moduleBySlug } from "@/lib/site/catalog";
import { siteSignupOpen } from "@/lib/site/signup";

export const metadata: Metadata = sitePageMeta({
  title: "ALTAIR pour les groupes de restauration",
  description:
    "Plusieurs sociétés et établissements dans un seul compte : rôles par module, accès par site, journal d'audit, HACCP, planning et achats suivis site par site.",
  path: "/decouvrir/groupes",
  image: shotOg(
    "/site/administration-d.webp",
    "Mes restaurants dans ALTAIR : établissements, sociétés et participations",
  ),
});

const TODAY: [string, string][] = [
  [
    "Supervision centralisée",
    "Un compte, un sélecteur d'établissement sur chaque écran : vous passez d'un site à l'autre sans vous reconnecter.",
  ],
  [
    "Gestion des équipes",
    "Planning, pointeuse, contrats et congés par établissement, avec les rattachements de chaque collaborateur.",
  ],
  [
    "Suivi des procédures",
    "Chaque site part du même modèle de plan d'hygiène et l'adapte à sa cuisine. L'HACCP du jour de chacun se consulte à tout moment.",
  ],
  [
    "Achats à plusieurs",
    "Une commande groupée pour plusieurs restaurants, un produit transféré de l'un à l'autre : les deux stocks suivent.",
  ],
  [
    "Traçabilité et journal d'audit",
    "Les relevés d'hygiène sont horodatés, signés et ne se réécrivent pas ; chaque modification est consignée : qui, quoi, quand.",
  ],
  [
    "Gestion des permissions",
    "Un rôle par module, en lecture ou en modification, limité si besoin à certains établissements.",
  ],
  [
    "Chiffre d'affaires et bénéfice du groupe",
    "Avec le module Finance et votre compte Pennylane : tout le groupe ou un seul établissement, comparé à l'an dernier. IA.LTAIR répond aussi à « Quel restaurant gagne le plus ? ».",
  ],
  [
    "Comparaison des établissements",
    "L'hygiène du jour, le coût matière et le bénéfice : trois tableaux où vos restaurants sont côte à côte. Le classement des achats peut arriver par e-mail chaque lundi.",
  ],
];
const SOON: [string, string][] = [
<<<<<<< HEAD
  [
    "Tableau de bord de groupe",
    "toutes les activités et toutes les alertes sur un seul écran, avec le module Pilotage.",
  ],
=======
  ["Comparaison des établissements", "les mêmes indicateurs côte à côte, sur un seul écran."],
  ["Alertes et tableaux de bord de groupe", "avec le module Pilotage."],
>>>>>>> origin/main
];

export default async function GroupsPage() {
  const signupOpen = await siteSignupOpen();
  const admin = moduleBySlug("multi-etablissements")!;
  return (
    <>
      <section className="ink st-night pb-20 pt-36 sm:pb-28 sm:pt-44">
        <div aria-hidden className="st-aurora" />
        <div aria-hidden className="st-stars" />
        <div aria-hidden className="st-gridlines" />
        <div className="st-wrap text-center">
          <p className="st-eyebrow" data-reveal>
            Groupes de restauration
          </p>
          <h1
            className="st-display mx-auto mt-5 max-w-5xl !text-[clamp(min(10vw,2.4rem),6.4vw,5rem)]"
            data-reveal
            style={delay(80)}
          >
            La puissance d&apos;un groupe. <span className="st-grad">Accessible à tous.</span>
          </h1>
          <p className="st-lead mx-auto mt-6 max-w-2xl" data-reveal style={delay(160)}>
            Que vous ayez un restaurant ou plusieurs enseignes, ALTAIR s&apos;organise comme votre entreprise&nbsp;: par
            société, par établissement, par fonction.
          </p>
          <div className="mt-9 flex flex-wrap justify-center gap-3" data-reveal style={delay(240)}>
            <Link href={signupOpen ? "/inscription" : "/login"} className="st-btn st-btn-red">
              {signupOpen ? "Créer mon compte" : "Se connecter"}
              <ArrowRight className="h-4 w-4" aria-hidden />
            </Link>
            <Link href="/decouvrir/modules/multi-etablissements" className="st-btn st-btn-white">
              Voir le multi-établissements
            </Link>
          </div>
          <div className="mt-14">
            <ControlCenter />
          </div>
        </div>
      </section>

      <section className="st-wrap st-serre py-24 sm:py-32">
        <SectionHead
          eyebrow="En service aujourd'hui"
          title="Ce qu'un directeur d'exploitation fait déjà avec ALTAIR."
        />
        <ul className="st-bloc mt-14 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {TODAY.map(([t, d], i) => (
            <li key={t} className="st-card st-spot st-tilt p-6" data-reveal style={delay((i % 4) * 80)}>
              <h3 className="font-display text-lg font-bold tracking-[-0.02em]">{t}</h3>
              <p className="mt-2 text-sm leading-relaxed text-muted">{fr(d)}</p>
            </li>
          ))}
        </ul>
      </section>

      <section className="border-y border-border bg-bg st-serre py-24 sm:py-32">
        <div className="st-wrap grid items-center gap-12 lg:grid-cols-[1fr_1.5fr]">
          <div data-reveal="left">
            <p className="st-eyebrow">Structure et administration</p>
            <h2 className="st-h2 mt-4 !text-[clamp(1.9rem,4vw,3.2rem)]">{admin.title}</h2>
            <p className="st-lead mt-5">{admin.intro}</p>
            <Link href="/decouvrir/modules/multi-etablissements" className="st-link mt-7">
              Le détail du multi-établissements
              <ArrowRight className="h-4 w-4" aria-hidden />
            </Link>
          </div>
          <div data-reveal="scale">
            <AdaptiveShot shot={admin.shots.desktop} />
            <Captured />
          </div>
        </div>
      </section>

      <section className="st-wrap st-serre py-24 sm:py-32">
        <SectionHead
          eyebrow="Bientôt"
          title="Ce qui arrive ensuite."
          lead="Nous préférons vous le dire clairement : cette vue n'est pas encore ouverte aux membres. Elle arrivera dans le même compte."
        />
        <ul className="mx-auto mt-12 grid max-w-2xl gap-3">
          {SOON.map(([t, d], i) => (
            <li
              key={t}
              className="flex items-start gap-4 rounded-3xl border border-dashed border-border-strong p-6"
              data-reveal
              style={delay((i % 2) * 90)}
            >
              <span className="st-soon mt-1 shrink-0">Bientôt</span>
              <p className="text-body leading-relaxed">
                <b className="font-semibold">{t}</b>, <span className="text-muted">{d}</span>
              </p>
            </li>
          ))}
        </ul>
      </section>
      <FinalCta signupOpen={signupOpen} />
    </>
  );
}
