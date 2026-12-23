"use server";
import { currentSession } from "@/lib/auth/session";
import { guidesForPage, termsForPage, type GlossaryTerm, type HelpGuide } from "@/lib/help";
import { guidesOf } from "@/lib/help/access";
import { asText } from "@/lib/web/action-args";

export type PageHelpContent = {
  guides: Pick<HelpGuide, "slug" | "title" | "steps" | "tip" | "href" | "open">[];
  terms: Pick<GlossaryTerm, "slug" | "term" | "text" | "formula">[];
};

/** Aide de la page ouverte, chargée seulement quand on la demande. Lecture seule, aucune donnée du restaurant. */
export async function pageHelpAction(raw: string): Promise<PageHelpContent> {
  raw = asText(raw);
  const path = raw.slice(0, 200);
  const s = await currentSession();
  if (!s?.ctx || !s.org) return { guides: [], terms: [] };
  const guides = guidesForPage(path, await guidesOf({ ...s, ctx: s.ctx, org: s.org }));
  return {
    guides: guides.map(({ slug, title, steps, tip, href, open }) => ({ slug, title, steps, tip, href, open })),
    terms: termsForPage(path).map(({ slug, term, text, formula }) => ({ slug, term, text, formula })),
  };
}
