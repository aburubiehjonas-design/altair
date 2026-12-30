import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { insecable } from "@/lib/format/espaces";
import {
  answerLang,
  foundText,
  guidesForPage,
  salarieHelp,
  searchHelp,
  type HelpGuide,
  type HelpHits,
} from "@/lib/help";
import { MY_TABS, pageAnswer, type PageAsked } from "@/lib/help/page-demandee";
import { redMessage } from "@/lib/help/message-rouge";
import { themesOf } from "@/lib/help/themes";
import { HELP_QUESTION_MAX } from "@/lib/help/question-max";
import { guidesAfter, helpEmergency } from "@/lib/help/urgence";
import { autreLangue } from "@/lib/search/autre-langue";
import { BoutonDemande } from "@/components/help/bouton";
import { EtatDemande } from "@/components/help/etat";
import { PageDemandee } from "@/components/help/page-demandee";
import { langueAide } from "@/lib/help/mots-langues";
import { DansMaLangue } from "@/components/help/mots-langue";
import { AutreLangue } from "@/components/help/autre-langue";
import { CallNumbers, EmergencyNotice } from "@/components/emergency-notice";
import { isPlanningOnly } from "@/lib/team/access-parts";
import { Fold } from "@/components/help/fold";
import { mySpacePage } from "@/components/help/open";
import { HelpSearch } from "@/components/help/search-box";
import { UnknownWords } from "@/components/help/unknown-words";
import { GuideSteps } from "@/components/help/steps";
import { buttonClass } from "@/components/ui/primitives";
import { BackLink } from "@/components/team/my-space/back-link";
import type { ReactNode } from "react";

/** Le titre suit la question : c'est lui que lit un lecteur d'écran quand la page de réponses s'ouvre. */
export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<Metadata> {
  const { q } = await searchParams;
  return { title: typeof q === "string" && q.trim() ? `Réponses à « ${q.trim().slice(0, 100)} »` : "Aide" };
}

/** La réponse est déjà dite : pas de message rouge à expliquer en plus. */
const answered = (hits: HelpHits | null) => !!hits?.missing || !!hits?.button || !!hits?.states;

/** La page ou le bouton que la question nomme (tours 210 et 211). */
function Nomme({ asked, hits }: { asked: readonly PageAsked[]; hits: HelpHits | null }) {
  return (
    <>
      {asked.length > 0 && (
        <section className="mb-6 rounded-2xl border border-border bg-surface px-4 py-4 shadow-xs">
          <h2 className="mb-2 text-body font-bold text-fg">« {asked[0]!.label} »</h2>
          <PageDemandee pages={asked} gestures={hits !== null && hits.guides.length > 0} />
        </section>
      )}
      {hits?.button && (
        <section className="mb-6 rounded-2xl border border-border bg-surface px-4 py-4 shadow-xs">
          <h2 className="mb-2 text-body font-bold text-fg">« {hits.button.label} »</h2>
          <BoutonDemande button={hits.button} mine />
        </section>
      )}
      {hits?.states && (
        <section className="mb-6 rounded-2xl border border-border bg-surface px-4 py-4 shadow-xs">
          <h2 className="mb-2 text-body font-bold text-fg">« {hits.states.label} »</h2>
          <EtatDemande states={hits.states} />
        </section>
      )}
    </>
  );
}

/** Guides de la question posée. */
function CommentFaire({
  hits,
  red,
  box,
  list,
  guides,
  also,
}: {
  hits: HelpHits | null;
  red: Awaited<ReturnType<typeof redMessage>> | null;
  box: "divide-y divide-border rounded-2xl border border-border bg-surface px-4 shadow-xs";
  list: (items: readonly HelpGuide[], opens?: boolean) => ReactNode[];
  guides: HelpGuide[];
  also: HelpGuide[];
}) {
  return (
    <section aria-label="Guides">
      {hits && !red && <UnknownWords words={hits.unknown} />}
      {hits && <h2 className="mb-2 text-body font-bold text-fg">Comment faire</h2>}
      {/* Tour 94 : sans recherche, un titre par thème, que le lecteur d'écran annonce et saute. */}
      <div className={hits ? box : "space-y-5"} data-my-help>
        {hits
          ? list(guides)
          : themesOf("salarie", guides).map((t) => (
              <div key={t.title}>
                <h2 className="mb-2 text-body font-bold text-fg">{t.title ?? "Tous les autres guides"}</h2>
                <div className={box}>{list(t.guides)}</div>
              </div>
            ))}
      </div>
      {also.length > 0 && (
        <>
          <h2 className="mb-2 mt-4 text-body font-bold text-fg">Peut-être aussi</h2>
          <div className={box} data-help-also>
            {list(also, false)}
          </div>
        </>
      )}
    </section>
  );
}

/** La question n'est pas dans l'aide : à qui demander. */
function SansReponse({
  hits,
  urgent,
  red,
  guides,
  maybe,
  q,
  ask,
}: {
  hits: HelpHits | null;
  urgent: boolean;
  red: Awaited<ReturnType<typeof redMessage>> | null;
  guides: HelpGuide[];
  maybe: HelpGuide[];
  q: string;
  ask: string;
}) {
  return (
    <section className="mt-4 rounded-2xl border border-border bg-surface px-4 py-4 text-sm shadow-xs">
      <h2 className="mb-1 text-body font-bold text-fg">Votre question n&apos;est pas ici ?</h2>
      <p className="leading-relaxed text-muted">
        {hits &&
          !urgent &&
          !red &&
          !guides.length &&
          !maybe.length &&
          !hits.terms.length &&
          !answered(hits) &&
          `Rien trouvé pour « ${q} ». `}
        Pour vos horaires, vos heures ou votre paie, demandez à votre responsable. Pour un problème dans
        l&apos;application, écrivez à ALTAIR.
      </p>
      <Link href={ask} className={`${buttonClass("secondary")} mt-3 w-full sm:w-auto`}>
        Écrire à ALTAIR
      </Link>
      {q && (
        <Link href="/mon-planning/aide" className={`${buttonClass("ghost")} mt-3 w-full sm:w-auto`}>
          Voir toute l&apos;aide
        </Link>
      )}
    </section>
  );
}

/**
 * Aide du salarié, dans Mon espace (audit 360° du 23/12/2026) : un compte « Mon planning » seul n'ouvre pas la page Aide
 * d'ALTAIR. Ses gestes à lui, en phrases courtes, puis à qui demander.
 */
export default async function MyHelpPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("self.view");
  const help = salarieHelp(!isPlanningOnly(s.ctx));
  const sp = await searchParams;
  const q = (typeof sp.q === "string" ? sp.q : "").trim().slice(0, HELP_QUESTION_MAX);
  // Audit 360° (tour 6) : la recherche manquait ici, il fallait lire tous les titres.
  const danger = helpEmergency(q);
  // Une urgence : la consigne et les numéros, puis seulement ce qu'il faut faire ensuite (tour 132).
  const urgent = danger !== null;
  // « Where is my payslip » : lue dans la langue de la personne, puis cherchée en français (tour 204).
  const lue = autreLangue(q);
  // Langue reconnue, question non comprise : la chercher en français donnait des guides au hasard (tour 225).
  const demande = lue ? (lue.fr ?? "") : q;
  const { hits: found, asked } = demande
    ? pageAnswer(demande, MY_TABS, searchHelp(demande, help.guides, 4, help.answers), help.guides)
    : { hits: null, asked: [] };
  const hits: HelpHits | null =
    found && urgent ? { guides: guidesAfter(found.guides), terms: [], missing: found.missing, unknown: [] } : found;
  const named = answered(hits) || asked.length > 0;
  const red = hits && !named && !urgent ? redMessage(demande) : null;
  // Tour 35 : ouverte depuis une page de Mon espace, l'aide commence par les gestes de cette page.
  const from = mySpacePage(typeof sp.depuis === "string" ? sp.depuis : "");
  const here = from && !hits ? guidesForPage(from, help.guides) : [];
  const guides = hits ? hits.guides.slice(0, hits.sure) : help.guides.filter((g) => !here.includes(g));
  // Tour 54 : les guides seulement voisins viennent après, sous leur propre titre.
  const also = hits?.sure === undefined ? [] : hits.guides.slice(hits.sure);
  const maybe = hits?.maybe ?? [];
  const list = (items: readonly HelpGuide[], opens = !hits?.maybe) =>
    items.map((g, i) => (
      <Fold key={`${q ? i : ""}${g.slug}`} title={g.title} id={g.slug} open={Boolean(demande) && i === 0 && opens}>
        <GuideSteps guide={g} />
        {g.href !== from && (
          <Link href={g.href} className={`${buttonClass("primary")} mt-4 w-full sm:w-auto`}>
            <span>Ouvrir « {g.open} »</span>
            <ArrowRight className="h-4 w-4" aria-hidden />
          </Link>
        )}
      </Fold>
    ));
  const box = "divide-y divide-border rounded-2xl border border-border bg-surface px-4 shadow-xs";
  const ask = `/idees?${new URLSearchParams({ depuis: "/mon-planning/aide", type: "question", ...(q ? { sujet: q } : {}) })}`;
  return (
    <div className="max-w-2xl">
      <BackLink href={from ?? "/mon-planning/moi"}>{from ? "Retour" : "Moi"}</BackLink>
      <h1 className="mb-4 text-h3 font-bold tracking-[-0.02em] text-fg">Aide</h1>
      <HelpSearch
        q={q}
        action="/mon-planning/aide"
        placeholder="Ex. poser un congé"
        langues={false}
        found={
          danger ? "Une consigne d'urgence, juste en dessous." : red ? "Une réponse trouvée." : hits && foundText(hits)
        }
      />
      <AutreLangue lue={lue} />
      <DansMaLangue q={q} lue={lue} langue={langueAide(sp.langue)} />
      {danger && (
        <div className="mb-6">
          <EmergencyNotice e={danger} />
        </div>
      )}
      {hits?.missing && (
        <p
          className="rounded-2xl border border-border bg-surface px-4 py-4 text-body text-fg shadow-xs"
          data-help-missing
          lang={answerLang(hits.missing)}
        >
          {insecable(hits.missing)}
          {!urgent && <CallNumbers text={hits.missing} />}
        </p>
      )}
      {!urgent && <Nomme asked={asked} hits={hits} />}
      {red && (
        <section className="mb-6 rounded-2xl border border-border bg-surface px-4 py-4 shadow-xs" data-help-red>
          <h2 className="mb-1 text-body font-bold text-fg">{red.titre}</h2>
          <p className="text-body text-fg">{red.texte}</p>
        </section>
      )}
      {hits && !urgent && hits.terms.length > 0 && (
        <section
          aria-labelledby="aide-mots"
          className="mb-6 rounded-2xl border border-border bg-surface px-4 py-4 shadow-xs"
          data-help-terms
        >
          <h2 id="aide-mots" className="mb-2 text-body font-bold text-fg">
            En clair
          </h2>
          <dl className="space-y-3 text-body text-fg">
            {hits.terms.map((t) => (
              <div key={t.slug}>
                <dt className="font-semibold">{t.term}</dt>
                <dd>{insecable(t.text)}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}
      {here.length > 0 && (
        <section aria-labelledby="aide-ici" className="mb-6">
          <h2 id="aide-ici" className="mb-2 text-body font-bold text-fg">
            Sur la page où vous étiez
          </h2>
          <div className={box} data-my-help-here>
            {list(here)}
          </div>
        </section>
      )}
      {guides.length > 0 && <CommentFaire hits={hits} red={red} box={box} list={list} guides={guides} also={also} />}
      {maybe.length > 0 && (
        <section aria-labelledby="aide-peut-etre" data-help-maybe>
          <h2 id="aide-peut-etre" className="mb-2 text-body font-bold text-fg">
            Rien de sûr. Peut-être l&apos;un de ces guides ?
          </h2>
          {hits && <UnknownWords words={hits.unknown} />}
          <div className={box}>{list(maybe)}</div>
        </section>
      )}
      <SansReponse hits={hits} urgent={urgent} red={red} guides={guides} maybe={maybe} q={q} ask={ask} />
    </div>
  );
}
