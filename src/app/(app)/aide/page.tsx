import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { canSearch } from "@/lib/shell/navigation";
import { safePagePath } from "@/lib/feedback/rules";
import { foundText, ownGuide, searchHelp, heardQuestion, type HelpGuide, type HelpHits } from "@/lib/help";
import { buttonHere } from "@/lib/help/boutons";
import { menuPages, pageAnswer, type PageAsked } from "@/lib/help/page-demandee";
import { elsewhereGuide, guidesOf, lockedGuide, myOwnGuides, otherModuleGuide } from "@/lib/help/access";
import { knownRule } from "@/lib/help/regle-connue";
import { HELP_QUESTION_MAX } from "@/lib/help/question-max";
import { enToutesLettres } from "@/lib/help/sms";
import { autreLangue } from "@/lib/search/autre-langue";
import { guidesAfter, helpEmergency, lifeAtRisk } from "@/lib/help/urgence";
import { storeAppAllows, storeAppFromUserAgent } from "@/lib/pwa/store-apps";
import { EmergencyNotice } from "@/components/emergency-notice";
import { AutreLangue } from "@/components/help/autre-langue";
import { HelpSearch } from "@/components/help/search-box";
import { PageHeader } from "@/components/ui/primitives";
import { menuCategories } from "../menu-categories";
import { AccueilAide } from "./aide-accueil";
import { ApresUrgence, reponsesAide } from "./aide-reponses";
import type { NavCategory } from "@/lib/shell/categories";
import type { KnownRule } from "@/lib/help/regle-connue";

/** Le titre suit la question : c'est lui que lit un lecteur d'écran quand la page de réponses s'ouvre. */
export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<Metadata> {
  const { q } = await searchParams;
  return { title: typeof q === "string" && q.trim() ? `Réponses à « ${q.trim().slice(0, 100)} »` : "Aide" };
}

/** La page d'aide et la réponse trouvée. */
async function AideView({
  from,
  q,
  lue,
  danger,
  found,
  hits,
  s,
  ask,
  search,
  categories,
  other,
  away,
  own,
  locked,
  rule,
  asked,
  app,
  guides,
}: {
  from: string | null;
  q: string;
  lue: ReturnType<typeof autreLangue>;
  danger: Awaited<ReturnType<typeof helpEmergency>>;
  found: string | null;
  hits: Awaited<ReturnType<typeof searchHelp>> | null;
  s: Awaited<ReturnType<typeof requirePage>>;
  ask: string;
  search: boolean;
  categories: NavCategory[];
  other: Awaited<ReturnType<typeof otherModuleGuide>> | null;
  away: Awaited<ReturnType<typeof elsewhereGuide>> | null;
  own: Awaited<ReturnType<typeof ownGuide>> | null;
  locked: null | Awaited<ReturnType<typeof lockedGuide>>;
  rule: KnownRule | null;
  asked: PageAsked[];
  app: Awaited<ReturnType<typeof storeAppFromUserAgent>>;
  guides: Awaited<ReturnType<typeof guidesOf>>;
}) {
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
      <HelpSearch q={q} from={from} found={danger ? "Une consigne d'urgence, juste en dessous." : found} />
      <AutreLangue lue={lue} />
      {danger && (
        <div className="mb-6 max-w-3xl">
          <EmergencyNotice e={danger} />
        </div>
      )}
      {lifeAtRisk(danger) ? (
        <ApresUrgence guides={guidesAfter(hits?.guides ?? [])} missing={hits?.missing ?? null} />
      ) : hits ? (
        await reponsesAide({
          s,
          q,
          demande: lue?.fr ?? q,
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
        })
      ) : (
        // Les applis des stores n'ont pas la loupe : l'accueil de l'aide ne la conseille pas.
        <AccueilAide s={s} from={from} ask={ask} search={search && !app} guides={guides} categories={categories} />
      )}
    </>
  );
}

/** Les guides trouvés, et la page ou le bouton que la question nomme. */
function trouver(demande: string, guides: HelpGuide[], from: string | null, categories: NavCategory[]) {
  if (!demande) return { hits: null, asked: [], direct: false };
  const { hits, asked } = pageAnswer(
    demande,
    menuPages(categories),
    buttonHere(searchHelp(demande, guides), from),
    guides,
  );
  return { hits, asked, direct: !!hits.missing || !!hits.button || !!hits.states || asked.length > 0 };
}

/** La réponse est donnée, mais aucun de ses gestes n'est permis à ce compte : le dire, au lieu de la laisser sans suite (tour 223). */
const answeredAlone = (hits: HelpHits, asked: readonly PageAsked[]) =>
  !hits.guides.length && !asked.length && (!!hits.missing || !!hits.states);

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
  const q = (typeof sp.q === "string" ? sp.q : "").trim().slice(0, HELP_QUESTION_MAX);
  const from = safePagePath(typeof sp.depuis === "string" ? sp.depuis : null);
  const guides = await guidesOf(s);
  // « Where is my payslip » : lue dans la langue de la personne, puis cherchée en français (tour 204).
  const lue = autreLangue(q);
  // Langue reconnue, question non comprise : la chercher en français donnait des guides au hasard (tour 225).
  const demande = lue ? (lue.fr ?? "") : q;
  // Appli HACCP, tour 133 : dans une appli des stores, un autre module sans guide s'ouvrait sur une rubrique vide.
  const app = storeAppFromUserAgent((await headers()).get("user-agent"));
  const categories = (await menuCategories(s)).filter((c) => !app || storeAppAllows(app, c.href));
  // Un bouton ou une page nommés sont la réponse : ni règle, ni geste d'un autre module à côté (tours 210 et 211).
  const { hits, asked, direct } = trouver(demande, guides, from, categories);
  const danger = helpEmergency(q);
  const other = hits && !direct ? await otherModuleGuide(s, demande, guides) : null;
  const away = hits && !direct ? await elsewhereGuide(s, demande, guides) : null;
  const own = hits && !hits.button && !hits.states && !asked.length ? ownGuide(demande, await myOwnGuides(s)) : null;
  const locked =
    !hits || own || other || away || (direct && !answeredAlone(hits, asked))
      ? null
      : await lockedGuide(s, demande, guides);
  // La règle demandée, sauf quand l'aide a déjà sa réponse ou qu'une consigne d'urgence passe d'abord (tour 147).
  const heard = hits && !direct && !danger ? heardQuestion(demande) : null;
  const rule =
    hits && !direct && !danger ? (knownRule(enToutesLettres(demande)) ?? (heard ? knownRule(heard) : null)) : null;
  const found =
    (rule && !rule.after) || asked.length || other || away || locked || (own && !hits?.guides.length)
      ? "Une réponse trouvée."
      : hits && foundText(hits);
  // Audit du 23/12 (CO-01) : la recherche suit le même droit que la loupe de l'en-tête (sinon « Accès refusé »).
  const search = !s.tablet && canSearch(s.ctx);
  const ask = `/idees?${new URLSearchParams({ ...(from ? { depuis: from } : {}), type: "question", ...(q ? { sujet: q } : {}) })}`;
  // Appelée comme une fonction, pas comme un composant : la page est rendue d'un seul tenant.
  return AideView({
    from,
    q,
    lue,
    danger,
    found,
    hits,
    s,
    ask,
    search,
    categories,
    other,
    away,
    own,
    locked,
    rule,
    asked,
    app,
    guides,
  });
}
