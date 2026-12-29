/** Page Aide : réponses à une question. */
import { headers } from "next/headers";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { insecable } from "@/lib/format/espaces";
import { storeAppAllows, storeAppFromUserAgent } from "@/lib/pwa/store-apps";
import { answerLang, ownGuide, type HelpGuide, type HelpHits } from "@/lib/help";
import { elsewhereGuide, lockedGuide, otherModuleGuide } from "@/lib/help/access";
import type { PageAsked } from "@/lib/help/page-demandee";
import type { KnownRule } from "@/lib/help/regle-connue";
import { HURT_GUIDES } from "@/lib/help/search-rules";
import { coversAllEstablishments } from "@/lib/services/core/scope";
import { searchPages } from "@/lib/search/pages";
import { CallNumbers } from "@/components/emergency-notice";
import { BoutonDemande } from "@/components/help/bouton";
import { Elsewhere } from "@/components/help/elsewhere";
import { EtatDemande } from "@/components/help/etat";
import { PageDemandee } from "@/components/help/page-demandee";
import { UnknownWords } from "@/components/help/unknown-words";
import { GuideList } from "@/components/help/guide-list";
import { TermText } from "@/components/help/steps";
import { Card, CardTitle, buttonClass } from "@/components/ui/primitives";
import { menuCategories } from "../menu-categories";

type Trouve = {
  s: Awaited<ReturnType<typeof requirePage>>;
  q: string;
  /** La question en français, quand elle a été écrite dans une autre langue. */
  demande: string;
  ask: string;
  search: boolean;
  categories: Awaited<ReturnType<typeof menuCategories>>;
  hits: HelpHits;
  other: Awaited<ReturnType<typeof otherModuleGuide>>;
  away: Awaited<ReturnType<typeof elsewhereGuide>>;
  own: ReturnType<typeof ownGuide>;
  locked: Awaited<ReturnType<typeof lockedGuide>>;
  rule: KnownRule | null;
  /** Page du menu demandée par son nom. */ asked: PageAsked[];
};

/** Guides proches de la question. */
function PeutEtreAussi({ near, other, hits }: { near: boolean; other: Trouve["other"]; hits: Trouve["hits"] }) {
  return (
    <Card>
      <CardTitle>{near ? "Peut-être aussi" : "Comment faire"}</CardTitle>
      {!other && !near && <UnknownWords words={hits.unknown} />}
      <GuideList guides={hits.guides.slice(0, near ? 3 : hits.sure)} />
      {!near && hits.sure !== undefined && hits.sure < hits.guides.length && (
        <div className="mt-4 border-t border-border pt-4" data-help-also>
          <h3 className="mb-1 text-meta font-semibold text-muted">Peut-être aussi</h3>
          <GuideList guides={hits.guides.slice(hits.sure)} />
        </div>
      )}
    </Card>
  );
}

/** Aucune réponse : ce que l'aide sait faire, et où demander. */
function RienTrouve({ none, q, hits, ask }: { none: boolean; q: string; hits: Trouve["hits"]; ask: string }) {
  return (
    <Card data-help-none={none ? "" : undefined}>
      <CardTitle hint="L'équipe ALTAIR lit votre question et vous répond ici.">
        {none ? `Rien trouvé pour «\u00a0${q}\u00a0»` : "Ce n'est pas ce que vous cherchez ?"}
      </CardTitle>
      {none && hits.offTopic && (
        <p className="mb-3 text-body text-fg" data-help-off-topic>
          L&apos;aide répond aux questions sur ALTAIR et votre restaurant : planning, achats, hygiène, factures, avis…
          Essayez avec d&apos;autres mots.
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
  );
}

/** La page ou le bouton que la question nomme (tours 210 et 211). */
function Nomme({ asked, hits }: Pick<Trouve, "asked" | "hits">) {
  return (
    <>
      {asked.length > 0 && (
        <Card>
          <CardTitle>{`«\u00a0${asked[0]!.label}\u00a0»`}</CardTitle>
          <PageDemandee pages={asked} gestures={hits.guides.length > 0} />
        </Card>
      )}
      {hits.button && (
        <Card>
          <CardTitle>{`«\u00a0${hits.button.label}\u00a0»`}</CardTitle>
          <BoutonDemande button={hits.button} />
        </Card>
      )}
      {hits.states && (
        <Card>
          <CardTitle>{`«\u00a0${hits.states.label}\u00a0»`}</CardTitle>
          <EtatDemande states={hits.states} />
        </Card>
      )}
    </>
  );
}

/** Pages du menu qui ressemblent à la question, que ce compte et cette application ouvrent. */
function pagesProches(
  s: Trouve["s"],
  demande: string,
  categories: Trouve["categories"],
  hits: HelpHits,
  app: ReturnType<typeof storeAppFromUserAgent>,
) {
  if (hits.offTopic && demande.includes(" ")) return [];
  const can = (p: string) => hasPermission(s.ctx, p as Parameters<typeof hasPermission>[1]);
  const found = searchPages(categories, demande, can, 4)?.items ?? [];
  return found.filter((p) => !app || storeAppAllows(app, p.href));
}

/** Réponses à la question : guides, pages du menu, mots du lexique ; sinon, la question part à ALTAIR. */
export async function reponsesAide({
  s,
  q,
  demande,
  ask,
  search,
  categories,
  hits,
  other,
  away,
  own,
  locked,
  rule,
  asked,
}: Trouve) {
  // L'application masque les liens de ses autres modules : sans ce filtre, la carte « Ouvrir une page » restait vide.
  const app = storeAppFromUserAgent((await headers()).get("user-agent"));
  const pages = search && !asked.length ? pagesProches(s, demande, categories, hits, app) : [];
  const chooses = other !== null && hasPermission(s.ctx, "structure.manage") && (await coversAllEstablishments(s.ctx));
  const maybe = other || away || own || locked || rule ? [] : (hits.maybe ?? []);
  // « Un salarié s'est brûlé » sur un compte sans ce droit : « Changer son mot de passe » n'aide personne.
  const hurt = !!locked && HURT_GUIDES.some((x) => x === locked.slug);
  // Le vrai geste est refusé à ce compte, ou la réponse est déjà au-dessus : ces guides ne sont que des voisins (tours 55 et 169).
  const near = !!locked || !!rule?.message;
  const none =
    !rule &&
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
      {hits.states && <Nomme asked={asked} hits={hits} />}
      <GesteAilleurs other={other} chooses={chooses} away={away} locked={locked} own={own} missing={hits.missing} />
      {!hits.states && <Nomme asked={asked} hits={hits} />}
      {rule && !rule.after && <RegleConnue rule={rule} />}
      {!away && hits.defined && <MotsTrouves terms={hits.terms} />}
      {/* Le geste est ailleurs : les guides et les mots qui restent répondent moins bien, ils brouilleraient la réponse. */}
      {!away && !hurt && hits.guides.length > 0 && <PeutEtreAussi near={near} other={other} hits={hits} />}
      {rule?.after && <RegleConnue rule={rule} />}
      {maybe.length > 0 && (
        <Card data-help-maybe>
          <CardTitle hint="L'un de ces guides peut vous aider.">{`Rien de sûr pour «\u00a0${q}\u00a0»`}</CardTitle>
          <UnknownWords words={hits.unknown} />
          <GuideList guides={maybe} />
        </Card>
      )}
      {!away && !hits.defined && hits.terms.length > 0 && <MotsTrouves terms={hits.terms} />}
      {pages.length > 0 && <PagesTrouvees pages={pages} />}
      <RienTrouve none={none && !asked.length} q={q} hits={hits} ask={ask} />
    </div>
  );
}

/** Sous une urgence : seulement ce qu'il faudra faire ensuite. « Passer une commande » n'a rien à y faire (tour 132). */
export function ApresUrgence({ guides, missing }: { guides: readonly HelpGuide[]; missing: HelpHits["missing"] }) {
  return (
    <div className="max-w-3xl space-y-6" data-help-after>
      {(guides.length > 0 || missing) && (
        <Card>
          <CardTitle>Une fois tout le monde en sécurité</CardTitle>
          {missing && <p className="mb-3 text-body text-fg">{insecable(missing)}</p>}
          {guides.length > 0 && <GuideList guides={guides} />}
        </Card>
      )}
      <Link href="/aide" className={buttonClass("ghost")}>
        Voir toute l&apos;aide
      </Link>
    </div>
  );
}

/** La règle du métier demandée (« je peux recongeler ? »), celle d'IA.LTAIR, avec sa source. */
function RegleConnue({ rule }: { rule: KnownRule }) {
  return (
    <Card data-help-rule>
      <CardTitle>{rule.titre}</CardTitle>
      <p className="text-body text-fg">{rule.texte}</p>
      <CallNumbers text={rule.texte} />
      {rule.source && (
        <a
          href={rule.source.url}
          target="_blank"
          rel="noreferrer"
          className="mt-2 inline-flex min-h-11 items-center text-sm font-semibold text-accent underline underline-offset-2 sm:min-h-8"
        >
          {rule.source.label}
        </a>
      )}
    </Card>
  );
}

function GesteAilleurs({
  other,
  chooses,
  away,
  locked,
  own,
  missing,
}: Pick<Trouve, "other" | "away" | "locked" | "own"> & { chooses: boolean; missing: HelpHits["missing"] }) {
  return (
    <>
      {missing && (
        <Card data-help-missing>
          <p className="text-body text-fg" lang={answerLang(missing)}>
            {insecable(missing)}
          </p>
          <CallNumbers text={missing} />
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
    </>
  );
}

function MotsTrouves({ terms }: { terms: HelpHits["terms"] }) {
  return (
    <Card>
      <CardTitle>En clair</CardTitle>
      <dl className="space-y-4">
        {terms.map((t) => (
          <div key={t.slug}>
            <dt className="mb-1 text-body font-semibold text-fg">{t.term}</dt>
            <dd>
              <TermText term={t} />
            </dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

function PagesTrouvees({ pages }: { pages: NonNullable<ReturnType<typeof searchPages>>["items"] }) {
  return (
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
  );
}
