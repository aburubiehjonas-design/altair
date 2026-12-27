import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** Audit 360° Achats, tour 2 : règles d'affichage tenues par toutes les pages du module, pas seulement par celles corrigées. */
const ROOT = "src/app/(app)";
const pages = ["achats", "stocks", "menus", "fournisseurs"].flatMap((d) =>
  readdirSync(join(ROOT, d), { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".tsx"))
    .map((f) => join(ROOT, d, f)),
);

/** Tableaux de moins de quatre colonnes ou déjà doublés d'une liste au téléphone : ils tiennent dans l'écran. */
const FITS = new Set([
  "achats/page.tsx",
  "achats/tableau-de-bord/page.tsx",
  "stocks/inventaires/[id]/stock-compte.tsx",
]);

describe("tableaux Achats au téléphone (C03-044)", () => {
  it("aucun tableau large ne reste sans présentation en cartes", () => {
    const bare = pages.filter((f) => readFileSync(f, "utf8").includes("<table className={tableClass}"));
    expect(bare.map((f) => f.slice(ROOT.length + 1)).filter((f) => !FITS.has(f))).toEqual([]);
  });
});

/**
 * Tableaux sans cartes au téléphone, relus le 24/12/2026 : trois ou quatre colonnes courtes, page à imprimer, grille des
 * allergènes qui défile exprès, tableau caché au téléphone et remplacé par une liste.
 */
const VUS = [
  "achats/avoirs/[id]/imprimer/page.tsx",
  "achats/commandes/[id]/bon/page.tsx",
  "achats/factures/nouvelle/facture-lignes.tsx",
  "achats/page.tsx",
  "achats/receptions/reception-lists.tsx",
  "achats/tableau-de-bord/page.tsx",
  "fournisseurs/planning.tsx",
  "menus/[id]/nutrition-card.tsx",
  "menus/allergenes/page.tsx",
  "menus/importer/recipe-import-parties.tsx",
  "menus/recipe-form-suite.tsx",
  "stocks/inventaires/[id]/stock-compte.tsx",
];

describe("tout nouveau tableau Achats a sa version téléphone (C03-094)", () => {
  it("un tableau sans PhoneTable ni PHONE_CARDS doit tenir dans l'écran du téléphone", () => {
    const nus = pages.filter((f) =>
      [...readFileSync(f, "utf8").matchAll(/<table\b[^]*?>/g)].some(
        ([t]) => !/PHONE_(CARDS|ROWS)|table-cartes|max-md:\[&/.test(t),
      ),
    );
    expect(nus.map((f) => f.slice(ROOT.length + 1)).sort()).toEqual(VUS);
  });
});

describe("documents à imprimer lus au téléphone (C03-352, C03-353)", () => {
  it.each(["achats/commandes/[id]/bon/page.tsx", "achats/avoirs/[id]/imprimer/page.tsx"])(
    "%s : rien ne sort de l'écran, et le papier garde toutes ses colonnes",
    (f) => {
      const s = readFileSync(join(ROOT, f), "utf8");
      expect(s).not.toMatch(/(?<!sm:)min-w-136/);
      const hidden = s.match(/max-sm:hidden(?: print:table-cell)?/g) ?? [];
      expect(hidden.length).toBeGreaterThan(3);
      expect(hidden.every((c) => c.endsWith("print:table-cell"))).toBe(true);
    },
  );
});

describe("quantités et unités accordées (C03-045)", () => {
  it("« 3 bouteilles » : aucune page n'écrit la quantité et l'unité côte à côte sans les accorder", () => {
    const loose = /formatQuantity\([^`\n]*\)\} (?:\$)?\{[\w.!]*[uU]nit\}/;
    const found = pages.filter((f) => loose.test(readFileSync(f, "utf8")));
    expect(found.map((f) => f.slice(ROOT.length + 1))).toEqual([]);
  });
});

describe("listes longues par page (C03-022)", () => {
  it.each([
    ["achats/prix/page.tsx", 20],
    ["stocks/page.tsx", 30],
    ["stocks/rotation/page.tsx", 30],
  ])("%s : %i lignes par page", (f, n) => {
    const s = readFileSync(join(ROOT, f), "utf8");
    expect(s).toContain(`const PAGE = ${n};`);
    expect(s).toContain("<Pager");
  });
});
