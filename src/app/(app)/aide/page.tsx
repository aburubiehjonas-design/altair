import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { canSearch } from "@/lib/shell/navigation";
import { safePagePath } from "@/lib/feedback/rules";
import { foundText, ownGuide, searchHelp } from "@/lib/help";
import { elsewhereGuide, guidesOf, lockedGuide, myOwnGuides, otherModuleGuide } from "@/lib/help/access";
import { HelpSearch } from "@/components/help/search-box";
import { PageHeader } from "@/components/ui/primitives";
import { menuCategories } from "../menu-categories";
import { AccueilAide } from "./aide-accueil";
import { reponsesAide } from "./aide-reponses";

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
      {hits ? (
        await reponsesAide({ s, q, ask, search, categories, hits, other, away, own, locked })
      ) : (
        <AccueilAide s={s} from={from} ask={ask} search={search} guides={guides} categories={categories} />
      )}
    </>
  );
}
