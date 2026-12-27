/** Page Aide : guides par module, questions fréquentes et contact. */
import Link from "next/link";
import {
  ArrowRight,
  BookOpenText,
  LayoutGrid,
  Mail,
  MessageCircleQuestion,
  Search,
  Smartphone,
  Sparkles,
  UserRound,
} from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { GLOSSARY, HELP_AREAS, guidesForPage, moreForPage, termsForPage } from "@/lib/help";
import { guidesOf } from "@/lib/help/access";
import { themesOf } from "@/lib/help/themes";
import { EDITOR } from "@/lib/site/legal";
import { Fold } from "@/components/help/fold";
import { GuideList } from "@/components/help/guide-list";
import { pluriel } from "@/lib/format/pluriel";
import { TermText } from "@/components/help/steps";
import { Card, CardTitle, buttonClass } from "@/components/ui/primitives";
import { menuCategories } from "../menu-categories";
import { faqFor } from "./faq";

type Accueil = {
  s: Awaited<ReturnType<typeof requirePage>>;
  from: string | null;
  ask: string;
  search: boolean;
  guides: Awaited<ReturnType<typeof guidesOf>>;
  categories: Awaited<ReturnType<typeof menuCategories>>;
};

export function AccueilAide({ s, from, ask, search, guides, categories }: Accueil) {
  const here = from ? guidesForPage(from, guides) : [];
  const more = from && here.length ? moreForPage(from, guides, here) : [];
  const words = from ? termsForPage(from) : [];
  // Un module : ses guides, et son lien. Un module ouvert mais sans guide pour ce rôle garde son lien.
  const areas = HELP_AREAS.filter((a) => a.code !== "depart")
    .map((a) => ({
      ...a,
      guides: guides.filter((g) => g.area === a.code),
      module: categories.find((c) => c.code === a.code && a.code !== "reglages"),
    }))
    .filter((a) => a.guides.length || a.module);
  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="min-w-0 space-y-6">
        {(here.length > 0 || words.length > 0) && (
          <Card data-aide-ici className="border-accent/40">
            <CardTitle>Sur la page où vous étiez</CardTitle>
            <GuideList guides={here} />
            {more.length > 0 && (
              <div className="border-t border-border" data-aide-suite>
                <Fold title={`${pluriel(more.length, "autre geste", "autres gestes")} sur cette page`}>
                  <GuideList guides={more} columns />
                </Fold>
              </div>
            )}
            {words.length > 0 && (
              <div className="mt-2 divide-y divide-border border-t border-border">
                {words.map((t) => (
                  <Fold key={t.slug} title={t.term} hint="En clair">
                    <TermText term={t} />
                  </Fold>
                ))}
              </div>
            )}
          </Card>
        )}
        <PremiersPas guides={guides} />
        {areas.length > 0 && (
          <Card data-aide-modules>
            <CardTitle hint="Chaque geste expliqué étape par étape.">Guides par module</CardTitle>
            <div className="divide-y divide-border">
              {areas.map((a) => (
                <Fold
                  key={a.code}
                  title={a.label}
                  hint={a.guides.length ? `${a.guides.length} guide${a.guides.length > 1 ? "s" : ""}` : undefined}
                >
                  {themesOf(a.code, a.guides).map((t) => (
                    <section key={t.title} aria-label={t.title ?? a.label} className="mb-3">
                      {t.title && <h3 className="mb-1 text-meta font-semibold text-muted">{t.title}</h3>}
                      <GuideList guides={t.guides} columns />
                    </section>
                  ))}
                  {a.module && (
                    <Link href={a.module.href} className={`${buttonClass("secondary")} mt-2`}>
                      Ouvrir {a.module.label}
                      <ArrowRight className="h-4 w-4" aria-hidden />
                    </Link>
                  )}
                </Fold>
              ))}
            </div>
          </Card>
        )}
        <Card data-aide-faq>
          <CardTitle>Questions fréquentes</CardTitle>
          <div className="divide-y divide-border">
            {faqFor(search).map((f) => (
              <Fold key={f.q} title={f.q}>
                <p className="text-sm leading-relaxed text-muted">{f.a}</p>
              </Fold>
            ))}
          </div>
        </Card>
      </div>

      <div className="min-w-0 space-y-6">
        <Contact ask={ask} />
        <Liens search={search} platformAdmin={s.user.platformAdmin} />
      </div>
    </div>
  );
}

function PremiersPas({ guides }: Pick<Accueil, "guides">) {
  const first = guides.filter((g) => g.area === "depart");
  // Tour 49 : au téléphone, sept lignes repoussaient les modules. Les gestes sur les accès se rangent ensemble.
  const access = first.filter((g) => g.needs.includes("members.manage") && g.slug !== "inviter-un-collegue");
  const start = access.length > 1 ? first.filter((g) => !access.includes(g)) : first;
  if (!start.length) return null;
  return (
    <Card data-aide-depart>
      <CardTitle>Premiers pas</CardTitle>
      <GuideList guides={start} columns />
      {access.length > 1 && (
        <div className="border-t border-border">
          <Fold title="Gérer les accès de l'équipe" hint={`${access.length} guides`}>
            <GuideList guides={access} columns />
          </Fold>
        </div>
      )}
    </Card>
  );
}

function Contact({ ask }: { ask: string }) {
  const mail = EDITOR.email;
  return (
    <Card data-aide-contact>
      <CardTitle hint="L'équipe ALTAIR vous répond. Vous suivez la réponse au même endroit.">
        Vous êtes bloqué ?
      </CardTitle>
      <Link href={ask} className={`${buttonClass("primary")} w-full`} data-help-ask>
        <MessageCircleQuestion className="h-4 w-4" aria-hidden />
        Poser une question
      </Link>
      <Link href={ask.replace("type=question", "type=probleme")} className={`${buttonClass("secondary")} mt-2 w-full`}>
        Signaler un problème
      </Link>
      <div className="mt-3 border-t border-border pt-1 text-sm">
        <Link href="/idees#mes-demandes" className="flex min-h-11 items-center font-medium text-accent hover:underline">
          Mes demandes et leurs réponses
        </Link>
        {mail && (
          <a
            href={`mailto:${mail}?subject=${encodeURIComponent("Assistance ALTAIR")}`}
            className="flex min-h-11 min-w-0 items-center gap-2 font-medium text-accent hover:underline"
          >
            <Mail className="h-4 w-4 shrink-0" aria-hidden />
            <span className="min-w-0 [overflow-wrap:anywhere]">{mail}</span>
          </a>
        )}
        <Link href="/assistance" className="flex min-h-11 items-center font-medium text-accent hover:underline">
          Page d&apos;assistance
        </Link>
      </div>
    </Card>
  );
}

function Liens({ search, platformAdmin }: { search: boolean; platformAdmin: boolean }) {
  const links = [
    ...(search
      ? [
          {
            href: "/recherche",
            icon: Search,
            label: "Chercher",
            text: "Une page, un salarié, un produit, un appareil.",
          },
        ]
      : []),
    { href: "/modules", icon: LayoutGrid, label: "Mes modules", text: "Tous les modules affichés pour vous." },
    {
      href: "/aide/applications",
      icon: Smartphone,
      label: "Les applications",
      text: "Installer HACCP, Planning, Pointeuse, Commande et Marketing.",
    },
    { href: "/profil", icon: UserRound, label: "Mon compte", text: "Nom, e-mail, mot de passe." },
    ...(platformAdmin
      ? [{ href: "/nouveautes", icon: Sparkles, label: "Nouveautés", text: "Ce qui a changé à chaque version." }]
      : []),
  ];
  return (
    <ul
      className="grid max-sm:divide-y max-sm:divide-border max-sm:overflow-hidden max-sm:rounded-[var(--radius-card)] max-sm:border max-sm:border-border max-sm:bg-surface sm:grid-cols-2 sm:gap-3 lg:grid-cols-1"
      data-aide-links
    >
      {[
        {
          href: "/aide/lexique",
          icon: BookOpenText,
          label: "Les mots expliqués",
          text: `${GLOSSARY.length} mots des chiffres, de l'hygiène et de la paie.`,
        },
        ...links,
      ].map((l) => (
        <li key={l.href}>
          <Link
            href={l.href}
            className="flex h-full items-start gap-3 bg-surface px-4 py-3 hover:border-accent sm:rounded-[var(--radius-card)] sm:border sm:border-border sm:p-4"
          >
            <l.icon className="mt-0.5 h-5 w-5 shrink-0 text-accent" aria-hidden />
            <span className="min-w-0">
              <span className="block font-semibold text-fg">{l.label}</span>
              <span className="mt-0.5 block text-sm text-muted">{l.text}</span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
