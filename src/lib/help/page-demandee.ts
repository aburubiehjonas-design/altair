/**
 * « À quoi sert la page Équipe ? », « où est Mon compte ? » (tour 211) : la personne lit un nom du menu. Le lien vers la page
 * arrivait tout en bas, sous des guides sans rapport (« Retirer une fiche de poste »). La page passe d'abord, avec ce qu'on y fait.
 */
import { searchKey } from "@/lib/search/pages";
import type { NavCategory } from "@/lib/shell/categories";
import { guidesForPage, type HelpGuide, type HelpHits } from ".";
import { AFTER, BEFORE } from "./boutons";

export type PageAsked = { href: string; label: string; where: string };

const PAGE =
  "(?:(?:le|la|l|une?|ce|cette|du|de la|au|sur la|sur l|dan la) )?(?:page|ecran|menu|module|rubrique|onglet)";
const NAMED = new RegExp(`^(?:${BEFORE} )?${PAGE} (?:qui s appelle )?`);
const ASKED = new RegExp(`^${BEFORE} `);

/** Onglets de Mon espace, en bas de l'écran du salarié (`src/app/mon-planning/tabs.tsx`, comparés par un test). */
export const MY_TABS: readonly PageAsked[] = [
  { href: "/mon-planning", label: "Planning", where: "" },
  { href: "/mon-planning/pointer", label: "Pointer", where: "" },
  { href: "/mon-planning/heures", label: "Heures", where: "" },
  { href: "/mon-planning/absences", label: "Absences", where: "" },
  { href: "/mon-planning/documents", label: "Documents", where: "" },
  { href: "/mon-planning/moi", label: "Moi", where: "" },
];

/** Pages du menu de ce compte, avec la rubrique où les trouver. */
export const menuPages = (categories: readonly NavCategory[]): PageAsked[] =>
  categories.flatMap((c) =>
    c.entries.flatMap((e) => [
      { href: e.href, label: e.label, where: c.label },
      ...(e.children ?? []).map((k) => ({ href: k.href, label: k.label, where: `${c.label} › ${e.label}` })),
    ]),
  );

/** Pages dont le nom exact est demandé : plusieurs quand le même nom est dans deux rubriques (« Factures »). */
export function pagesAsked(written: string, pages: readonly PageAsked[]): PageAsked[] {
  const asked = searchKey(written);
  const frame = NAMED.exec(asked)?.[0];
  const bare = frame ? null : ASKED.exec(asked)?.[0];
  if (!frame && !bare) return [];
  const words = asked.slice((frame ?? bare)!.length).split(" ");
  // Sans le mot « page », le nom doit être seul : « où est planning de samedi » cherche autre chose.
  for (let n = Math.min(words.length, 8); n >= (frame ? 1 : words.length) && n > 0; n--) {
    if (n < words.length && !AFTER.test(words[n]!) && words[n] !== "des") continue;
    const key = words.slice(0, n).join(" ");
    const found = pages.filter((p) => searchKey(p.label) === key);
    if (found.length) return found.filter((p, i) => found.findIndex((x) => x.href === p.href) === i).slice(0, 3);
  }
  return [];
}

/**
 * La page nommée devient la réponse : ses gestes remplacent les guides trouvés par les mots. Une réponse franche, un bouton
 * nommé comme tel ou un mot du lexique (« c'est quoi une mercuriale ») gardent leur place, sauf si la phrase dit « la page ».
 */
export function pageAnswer(
  written: string,
  pages: readonly PageAsked[],
  hits: HelpHits,
  guides: readonly HelpGuide[],
): { hits: HelpHits; asked: PageAsked[] } {
  const said = NAMED.test(searchKey(written));
  if (hits.missing || (!said && (hits.defined || hits.button?.sure))) return { hits, asked: [] };
  const asked = pagesAsked(written, pages);
  if (!asked.length) return { hits, asked };
  const here = [...new Set(asked.flatMap((p) => guidesForPage(p.href, guides, asked.length > 1 ? 3 : 5)))];
  return { asked, hits: { guides: here, sure: here.length, terms: [], missing: null, unknown: [] } };
}
