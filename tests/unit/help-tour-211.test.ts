import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SALARIE_ANSWERS, SALARIE_GUIDES, guidesFor, searchHelp } from "@/lib/help";
import { phrasesOf } from "@/lib/help/guide-phrases";
import { MY_TABS, menuPages, pageAnswer, pagesAsked } from "@/lib/help/page-demandee";
import { categoriesFor } from "@/lib/shell/categories";
import { navigationFor } from "@/lib/shell/navigation";

const GERANT = guidesFor({ can: () => true, open: () => true });
const PAGES = menuPages(
  categoriesFor(
    [],
    navigationFor({ userId: "u", organizationId: "o", role: "owner", establishmentIds: null }, { hasEmployee: false })
      .modules,
  ),
);
const ask = (q: string) => pageAnswer(q, PAGES, searchHelp(q, GERANT), GERANT);

describe("tour 211 : « à quoi sert cette page ? »", () => {
  it.each(["à quoi sert la page X", "où est la page X", "je ne trouve pas la page X", "où est X"])(
    "%s : chaque page du menu s'ouvre",
    (phrase) => {
      expect(PAGES.length).toBeGreaterThan(50);
      const lost = PAGES.filter((p) => !pagesAsked(phrase.replace("X", p.label), PAGES).some((x) => x.href === p.href));
      expect(lost).toEqual([]);
    },
  );

  it("montre ce qu'on fait sur la page, pas des guides voisins", () => {
    const { asked, hits } = ask("à quoi sert la page Équipe");
    expect(asked[0]?.href).toBe("/equipe");
    expect(hits.guides.map((g) => g.slug)).toContain("ajouter-un-salarie");
    expect(hits.guides.map((g) => g.slug)).not.toContain("retirer-une-fiche-de-poste");
  });

  it.each([
    "où est l'équipe",
    "où sont mes factures",
    "où est planning de samedi",
    "la page est blanche",
    "c'est quoi une mercuriale",
    "comment faire le planning",
  ])("« %s » n'est pas le nom d'une page", (q) => {
    expect(ask(q).asked).toEqual([]);
  });

  it("aucune question connue de l'aide n'est prise pour une page", () => {
    const taken = GERANT.flatMap((g) => phrasesOf(g.slug)).filter((p) => pagesAsked(p, PAGES).length);
    expect(taken).toEqual([]);
  });

  it("les onglets de Mon espace portent le nom de l'écran", () => {
    const tabs = readFileSync("src/app/mon-planning/tabs.tsx", "utf8");
    const real = [...tabs.matchAll(/href: "([^"]+)",\s*label: "([^"]+)"/g)].map((m) => [m[1], m[2]]);
    expect(real.length).toBeGreaterThan(4);
    expect(MY_TABS.map((t) => [t.href, t.label])).toEqual(real);
    const q = "à quoi sert l'onglet Absences";
    const mine = pageAnswer(q, MY_TABS, searchHelp(q, SALARIE_GUIDES, 4, SALARIE_ANSWERS), SALARIE_GUIDES);
    expect(mine.asked[0]?.href).toBe("/mon-planning/absences");
    expect(mine.hits.guides[0]?.slug).toBe("demander-une-absence");
  });
});
