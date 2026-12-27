"use server";
import { currentSession } from "@/lib/auth/session";
import { cleanPath, guidesForPage, moreForPage, termsForPage, type GlossaryTerm, type HelpGuide } from "@/lib/help";
import { guidesOf, lockedGuides, mySpaceGuides } from "@/lib/help/access";
import { logged } from "@/lib/fallback";
import { accessAdmins } from "@/lib/services/account/members";
import { asText } from "@/lib/web/action-args";

export type PageHelpContent = {
  guides: Pick<HelpGuide, "slug" | "title" | "steps" | "tip" | "href" | "open">[];
  /** Les gestes suivants de la page, repliés sous les premiers (tour 89). */
  more: PageHelpContent["guides"];
  /** Aucun geste ouvert à ce compte sur cette page : ceux qui existent pour qui en a le droit (tour 36). */
  locked: { titles: string[]; who: string } | null;
  terms: Pick<GlossaryTerm, "slug" | "term" | "text" | "formula">[];
};

const brief = ({ slug, title, steps, tip, href, open }: HelpGuide) => ({ slug, title, steps, tip, href, open });

/** Aide de la page ouverte, chargée seulement quand on la demande. Lecture seule, aucune donnée du restaurant. */
export async function pageHelpAction(raw: string): Promise<PageHelpContent> {
  raw = asText(raw);
  const path = raw.slice(0, 200);
  const s = await currentSession();
  if (!s?.ctx || !s.org) return { guides: [], more: [], locked: null, terms: [] };
  const ready = { ...s, ctx: s.ctx, org: s.org };
  const my = await mySpaceGuides(ready, cleanPath(path));
  const mine = my ? [] : await guidesOf(ready);
  const guides = my?.guides ?? guidesForPage(path, mine);
  const more = guides.length ? moreForPage(path, mine, guides) : [];
  const locked = guides.length || my ? [] : guidesForPage(path, await lockedGuides(ready), 3);
  return {
    guides: guides.map(brief),
    more: more.map(brief),
    locked: locked.length
      ? {
          titles: locked.map((g) => g.title),
          who:
            new Intl.ListFormat("fr", { type: "disjunction" }).format(
              await accessAdmins(ready.ctx).catch(logged("aide", [])),
            ) || "la personne qui gère les accès",
        }
      : null,
    terms: termsForPage(my?.page ?? path).map(({ slug, term, text, formula }) => ({ slug, term, text, formula })),
  };
}
