import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import {
  ArrowLeft,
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
import { hasPermission } from "@/lib/auth/permissions";
import { storeAppAllows, storeAppFromUserAgent } from "@/lib/pwa/store-apps";
import { canSearch } from "@/lib/shell/navigation";
import { safePagePath } from "@/lib/feedback/rules";
import {
  GLOSSARY,
  HELP_AREAS,
  foundText,
  guidesForPage,
  ownGuide,
  searchHelp,
  termsForPage,
  type HelpHits,
} from "@/lib/help";
import { elsewhereGuide, guidesOf, lockedGuide, myOwnGuides, otherModuleGuide } from "@/lib/help/access";
import { HURT_GUIDES } from "@/lib/help/search-rules";
import { coversAllEstablishments } from "@/lib/services/core/scope";
import { searchPages } from "@/lib/search/pages";
import { EDITOR } from "@/lib/site/legal";
import { Elsewhere } from "@/components/help/elsewhere";
import { Fold } from "@/components/help/fold";
import { UnknownWords } from "@/components/help/unknown-words";
import { GuideList } from "@/components/help/guide-list";
import { HelpSearch } from "@/components/help/search-box";
import { TermText } from "@/components/help/steps";
import { Card, CardTitle, PageHeader, buttonClass } from "@/components/ui/primitives";
import { menuCategories } from "../menu-categories";
import { faqFor } from "./faq";

/** Le titre suit la question : c'est lui que lit un lecteur d'écran quand la page de réponses s'ouvre. */
export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<Metadata> {
  const { q } = await searchParams;
  return { title: typeof q === "string" && q.trim() ? `Réponses à « ${q.trim().slice(0, 100)} »` : "Aide" };
}

/**
 * Centre d'aide (refait le 23/12/2026, audit 360° chantier 17) : une question en haut, les gestes de la page d'où l'on vient,
 * les guides de chaque module, le lexique, puis une vraie personne. Seuls les guides que ce compte peut suivre sont montrés.
 */
export default async function AidePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage();
  const sp = await searchParams;
  const q = (typeof sp.q === "string" ? sp.q : "").trim().slice(0, 100);
  const from = safePagePath(typeof sp.depuis === "string" ? sp.depuis : null);
  const guides = await guidesOf(s);
  const hits = q ? searchHelp(q, guides) : null;
  const other = hits && !hits.missing ? await otherModuleGuide(s, q, guides) : null;
  const away = hits && !hits.missing ? await elsewhereGuide(s, q, guides) : null;
  const own = hits ? ownGuide(q, await myOwnGuides(s)) : null;
  const locked = !hits || own || other || away || hits.missing ? null : await lockedGuide(s, q, guides);
  const found =
    other || away || locked || (own && !hits?.guides.length) ? "Une réponse trouvée." : hits && foundText(hits);
  const categories = await menuCategories(s);
  // Audit du 23/12 (CO-01) : la recherche suit le même droit que la loupe de l'en-tête (sinon « Accès refusé »).
  const search = !s.tablet && canSearch(s.ctx);
  const ask = `/idees?${new URLSearchParams({ ...(from ? { depuis: from } : {}), type: "question", ...(q ? { sujet: q } : {}) })}`;
  return (
    <>
      {from && from !== "/aide" && (
        <Link
          href={from}
          className="-mt-2 mb-1 inline-flex min-h-11 items-center gap-1.5 text-sm text-muted hover:text-fg"
          data-help-back
        >
          <ArrowLeft className="h-4 w-4" aria-hidden />
          Revenir où j&apos;étais
        </Link>
      )}
      <PageHeader title="Aide" />
      <HelpSearch q={q} from={from} found={found} />
      {hits ? await results(hits) : home()}
    </>
  );

  /** Réponses à la question : guides, pages du menu, mots du lexique ; sinon, la question part à ALTAIR. */
  async function results(hits: HelpHits) {
    // L'application masque les liens de ses autres modules : sans ce filtre, la carte « Ouvrir une page » restait vide.
    const app = storeAppFromUserAgent((await headers()).get("user-agent"));
    const pages =
      search && !(hits.offTopic && q.includes(" "))
        ? (
            searchPages(categories, q, (p) => hasPermission(s.ctx, p as Parameters<typeof hasPermission>[1]), 4)
              ?.items ?? []
          ).filter((p) => !app || storeAppAllows(app, p.href))
        : [];
    const chooses =
      other !== null && hasPermission(s.ctx, "structure.manage") && (await coversAllEstablishments(s.ctx));
    const maybe = other || away || own || locked ? [] : (hits.maybe ?? []);
    // « Un salarié s'est brûlé » sur un compte sans ce droit : « Changer son mot de passe » n'aide personne.
    const hurt = !!locked && HURT_GUIDES.some((x) => x === locked.slug);
    const none =
      !maybe.length &&
      !other &&
      !away &&
      !own &&
      !locked &&
      !hits.guides.length &&
      !hits.terms.length &&
      !hits.missing &&
      !pages.length;
    return (
      <div className="max-w-3xl space-y-6" data-help-results>
        {hits.missing && (
          <Card data-help-missing>
            <p className="text-body text-fg">{hits.missing}</p>
          </Card>
        )}
        {other && (
          <Card data-help-other-module>
            <p className="text-body text-fg">
              « {other.guide.title} » se fait dans le module {other.module}, que votre restaurant n&apos;affiche pas.
              {!chooses && " Demandez à la direction de l'afficher."}
            </p>
            {chooses && (
              <Link href="/?modules=1#gerer-modules" className={`${buttonClass("secondary")} mt-3`}>
                Gérer mes modules
              </Link>
            )}
          </Card>
        )}
        {away && (
          <Card data-help-elsewhere>
            <p className="mb-3 text-body font-semibold text-fg">{away.guide.title}</p>
            <Elsewhere place={away.place} />
          </Card>
        )}
        {locked && (
          <Card data-help-locked>
            <p className="text-body text-fg">
              Votre compte n&apos;a pas le droit de faire ce geste : « {locked.title} ». Demandez à la personne qui gère
              ALTAIR dans votre restaurant.
            </p>
          </Card>
        )}
        {own && (
          <Card data-help-own>
            <CardTitle>Pour vous, dans Mon espace</CardTitle>
            <GuideList guides={[own]} />
          </Card>
        )}
        {/* Le geste est ailleurs : les guides et les mots qui restent répondent moins bien, ils brouilleraient la réponse. */}
        {!away && !hurt && hits.guides.length > 0 && (
          <Card>
            {/* Le vrai geste est refusé à ce compte : ceux qui restent ne sont que des voisins (tour 55). */}
            <CardTitle>{locked ? "Peut-être aussi" : "Comment faire"}</CardTitle>
            {!other && !locked && <UnknownWords words={hits.unknown} />}
            <GuideList guides={hits.guides.slice(0, locked ? 3 : hits.sure)} />
            {!locked && hits.sure !== undefined && hits.sure < hits.guides.length && (
              <div className="mt-4 border-t border-border pt-4" data-help-also>
                <h3 className="mb-1 text-meta font-semibold text-muted">Peut-être aussi</h3>
                <GuideList guides={hits.guides.slice(hits.sure)} />
              </div>
            )}
          </Card>
        )}
        {maybe.length > 0 && (
          <Card data-help-maybe>
            <CardTitle hint="L'un de ces guides peut vous aider.">{`Rien de sûr pour «\u00a0${q}\u00a0»`}</CardTitle>
            <UnknownWords words={hits.unknown} />
            <GuideList guides={maybe} />
          </Card>
        )}
        {!away && hits.terms.length > 0 && (
          <Card>
            <CardTitle>En clair</CardTitle>
            <dl className="space-y-4">
              {hits.terms.map((t) => (
                <div key={t.slug}>
                  <dt className="mb-1 text-body font-semibold text-fg">{t.term}</dt>
                  <dd>
                    <TermText term={t} />
                  </dd>
                </div>
              ))}
            </dl>
          </Card>
        )}
        {pages.length > 0 && (
          <Card>
            <CardTitle>Ouvrir une page</CardTitle>
            <ul className="-mx-2">
              {pages.map((p) => (
                <li key={p.id}>
                  <Link
                    prefetch={false}
                    href={p.href}
                    className="flex min-h-12 items-center gap-3 rounded-xl px-2 py-2 text-body font-medium text-fg hover:bg-surface-2 hover:text-accent"
                  >
                    <span className="min-w-0 flex-1">
                      {p.title}
                      {p.detail && <span className="block truncate text-meta font-normal text-muted">{p.detail}</span>}
                    </span>
                    <ArrowRight className="h-4 w-4 shrink-0 text-muted" aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        )}
        <Card data-help-none={none ? "" : undefined}>
          <CardTitle hint="L'équipe ALTAIR lit votre question et vous répond ici.">
            {none ? `Rien trouvé pour «\u00a0${q}\u00a0»` : "Ce n'est pas ce que vous cherchez ?"}
          </CardTitle>
          {none && hits.offTopic && (
            <p className="mb-3 text-body text-fg" data-help-off-topic>
              L&apos;aide répond aux questions sur ALTAIR et votre restaurant : planning, achats, hygiène, factures,
              avis… Essayez avec d&apos;autres mots.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Link href={ask} className={buttonClass(none ? "primary" : "secondary")} data-help-ask>
              Poser cette question
            </Link>
            <Link href="/aide" className={buttonClass("ghost")}>
              Voir toute l&apos;aide
            </Link>
          </div>
        </Card>
      </div>
    );
  }

  function home() {
    const here = from ? guidesForPage(from, guides) : [];
    const words = from ? termsForPage(from) : [];
    const first = guides.filter((g) => g.area === "depart");
    // Tour 49 : au téléphone, sept lignes repoussaient les modules. Les gestes sur les accès se rangent ensemble.
    const access = first.filter((g) => g.needs.includes("members.manage") && g.slug !== "inviter-un-collegue");
    const start = access.length > 1 ? first.filter((g) => !access.includes(g)) : first;
    const mail = EDITOR.email;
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
      ...(s.user.platformAdmin
        ? [{ href: "/nouveautes", icon: Sparkles, label: "Nouveautés", text: "Ce qui a changé à chaque version." }]
        : []),
    ];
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
          {start.length > 0 && (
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
          )}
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
                    <GuideList guides={a.guides} columns />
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
          <Card data-aide-contact>
            <CardTitle hint="L'équipe ALTAIR vous répond. Vous suivez la réponse au même endroit.">
              Vous êtes bloqué ?
            </CardTitle>
            <Link href={ask} className={`${buttonClass("primary")} w-full`} data-help-ask>
              <MessageCircleQuestion className="h-4 w-4" aria-hidden />
              Poser une question
            </Link>
            <Link
              href={ask.replace("type=question", "type=probleme")}
              className={`${buttonClass("secondary")} mt-2 w-full`}
            >
              Signaler un problème
            </Link>
            <div className="mt-3 border-t border-border pt-1 text-sm">
              <Link
                href="/idees#mes-demandes"
                className="flex min-h-11 items-center font-medium text-accent hover:underline"
              >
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
        </div>
      </div>
    );
  }
}
