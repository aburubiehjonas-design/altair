import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { MODULE_PAGES, nearWord, searchKey, searchPages } from "@/lib/search/pages";
import { withSettings } from "@/lib/shell/settings-index";
import type { NavCategory } from "@/lib/shell/categories";

const cats = [
  {
    code: "finance",
    label: "Finance",
    icon: "x",
    href: "/finance",
    entries: [
      { href: "/finance/charges-fixes", label: "Charges fixes", icon: "x", also: [] },
      { href: "/finance/masse-salariale", label: "Masse salariale", icon: "x", also: [] },
    ],
  },
  {
    code: "rh",
    label: "RH",
    icon: "x",
    href: "/planning",
    entries: [
      {
        href: "/planning",
        label: "Planning",
        icon: "x",
        also: [],
        children: [{ href: "/planning/semaine", label: "Semaine type" }],
      },
    ],
  },
] as unknown as NavCategory[];

describe("Recherche des pages du menu (audit 100/100 C-12)", () => {
  it("accents, casse et pluriel ignorés", () => {
    expect(searchKey("Allergènes")).toBe(searchKey("allergene"));
    expect(searchKey("Congélateurs")).toBe("congelateur");
  });
  it("trouve par titre et par mot courant, seulement dans les entrées données", () => {
    expect(searchPages(cats, "planning")?.items.map((i) => i.href)).toEqual(["/planning"]);
    expect(searchPages(cats, "loyer")?.items.map((i) => [i.title, i.detail])).toEqual([["Charges fixes", "Finance"]]);
    expect(searchPages(cats, "salaires")?.items[0]?.href).toBe("/finance/masse-salariale");
    expect(searchPages(cats, "semaine type")?.items[0]?.detail).toBe("RH › Planning");
    // Avec une période (tour 25) : la page du mot, comme sans elle ; un titre complet garde sa période.
    expect(searchPages(cats, "loyer d'août")?.items[0]?.href).toBe("/finance/charges-fixes");
    expect(searchPages(cats, "août 2026")).toBeNull();
    // Page absente du menu de ce compte : jamais proposée.
    expect(searchPages(cats, "allergène")).toBeNull();
    const withHaccp = [
      ...cats,
      {
        code: "haccp",
        label: "HACCP",
        icon: "x",
        href: "/haccp",
        entries: [{ href: "/haccp", label: "HACCP", icon: "x", also: [] }],
      },
    ] as unknown as NavCategory[];
    // Sous-page du HACCP : seulement avec le droit de sa page.
    expect(searchPages(withHaccp, "allergène")).toBeNull();
    expect(searchPages(withHaccp, "allergènes", (p) => p === "haccp.view")?.items[0]?.href).toBe("/haccp/allergenes");
    expect(searchPages(withHaccp, "congélateur", (p) => p === "haccp.view")?.items.map((i) => i.href)).toEqual([
      "/haccp/equipements",
    ]);
    expect(
      searchPages(withHaccp, "congélateur", (p) => p === "haccp.view" || p === "haccp.record")?.items.map(
        (i) => i.href,
      ),
    ).toEqual(["/haccp/releves", "/haccp/equipements"]);
    expect(searchPages(cats, "x")).toBeNull();
  });
  it("tour 2 : une faute de frappe trouve quand même, après les résultats exacts", () => {
    expect(nearWord("frgo", "frigo")).toBe(true);
    expect(nearWord("planing", "planning")).toBe(true);
    expect(nearWord("plannnning", "planning")).toBe(false);
    expect(nearWord("ofri", "frigo")).toBe(false);
    // Quatre lettres : « pain » n'est pas « paie », « lait » n'est pas « fait » ; deux lettres inversées restent une faute.
    expect(nearWord("pain", "paie")).toBe(false);
    expect(nearWord("lait", "fait")).toBe(false);
    expect(nearWord("stcok", "stock")).toBe(true);
    expect(nearWord("piae", "paie")).toBe(true);
    expect(searchPages(cats, "planing")?.items[0]?.href).toBe("/planning");
    expect(searchPages(cats, "chrages")?.items[0]?.href).toBe("/finance/charges-fixes");
  });
  it("tour 2 : onglets RH avec le droit de leur page (bulletins : données sensibles)", () => {
    const rh = [
      {
        code: "rh",
        label: "RH & Planning",
        icon: "x",
        href: "/rh",
        entries: [{ href: "/rh", label: "RH", icon: "x", also: [] }],
      },
    ] as unknown as NavCategory[];
    expect(searchPages(rh, "bulletin", (p) => p === "team.view")).toBeNull();
    expect(searchPages(rh, "fiche de paie", (p) => p === "team.sensitive")?.items[0]?.href).toBe("/rh/bulletins");
    expect(searchPages(rh, "navigo", (p) => p === "team.view")?.items[0]?.href).toBe("/rh/transports");
    // Plusieurs mots : la page ne sort que si chacun ressemble à un de ses mots.
    expect(searchPages(rh, "fiche de paie", () => true)?.items.map((i) => i.href)).toEqual(["/rh/bulletins"]);
    const haccp = [
      {
        code: "haccp",
        label: "HACCP",
        icon: "x",
        href: "/haccp",
        entries: [{ href: "/haccp", label: "HACCP", icon: "x", also: [] }],
      },
    ] as unknown as NavCategory[];
    expect(searchPages(haccp, "fiche de paie", () => true)).toBeNull();
    expect(searchPages(haccp, "frgo", () => true)?.items.map((i) => i.href)).toEqual([
      "/haccp/releves",
      "/haccp/equipements",
    ]);
  });
});

describe("tour 12 : la bonne page d'abord", () => {
  const cat = (code: string, href: string, label: string) => ({
    code,
    label,
    icon: "x",
    href,
    entries: [{ href, label, icon: "x", also: [] }],
  });
  const menu = [
    cat("haccp", "/haccp", "HACCP"),
    cat("rh", "/equipe", "Équipe"),
    cat("rh", "/rh", "RH"),
    cat("achats", "/stocks/pertes", "Déclarations"),
    cat("achats", "/stocks/ratio-matiere", "Ratio matière"),
    cat("finance", "/finance/mon-argent", "Mon argent"),
    cat("finance", "/finance/factures", "Factures"),
    cat("reglages", "/profil", "Mon compte"),
  ] as unknown as NavCategory[];
  const hrefs = (q: string) => searchPages(menu, q, () => true)?.items.map((i) => i.href) ?? [];

  it("un mot trouvé au milieu d'un autre ne passe plus devant : « congés » n'est pas « décongélation »", () => {
    expect(hrefs("congés").slice(0, 2)).toEqual(["/rh/conges", "/equipe/demandes"]);
    expect(hrefs("congés")).not.toContain("/haccp/decongelation");
    expect(hrefs("ratio")).toEqual(["/stocks/ratio-matiere"]);
    expect(hrefs("démission")).toEqual(["/equipe"]);
    expect(hrefs("ca")[0]).toBe("/finance/mon-argent");
    // Rien de mieux : un morceau de mot reste utile.
    expect(hrefs("gélateur")).toContain("/haccp/equipements");
  });

  it("les petits mots ne comptent pas et l'ordre des mots est libre", () => {
    expect(hrefs("demande de congé")[0]).toBe("/equipe/demandes");
    expect(hrefs("faire une demande d'absence")).toEqual(["/equipe/demandes", "/rh/absences"]);
    expect(hrefs("paie bulletin")[0]).toBe("/rh/bulletins");
    expect(hrefs("facture altair")).toContain("/finance/factures");
  });

  it.each([
    ["budget", "/finance/budget"],
    ["prévisions", "/finance/previsions"],
    ["bénéfice", "/finance/benefice"],
    ["masse salariale", "/finance/masse-salariale"],
    ["impôt", "/finance/benefice"],
    ["embaucher", "/equipe/nouveau"],
    ["écart", "/haccp/actions-correctives"],
  ])("« %s » ouvre sa page", (q, href) => expect(hrefs(q)[0]).toBe(href));

  it("sans le droit de la page, elle n'est pas proposée", () => {
    expect(searchPages(menu, "chiffres du comptable", (p) => p === "finance.view")).toBeNull();
    expect(searchPages(menu, "embaucher", (p) => p === "team.view")).toBeNull();
  });

  it("chaque page proposée existe et demande bien le droit annoncé", () => {
    for (const p of Object.values(MODULE_PAGES).flat()) {
      const src = readFileSync(`src/app/(app)${p.href}/page.tsx`, "utf8");
      const guard = /requirePage\("([^"]+)"\)/.exec(src)?.[1];
      // Administratif : la page vérifie d'abord le droit de son menu, déjà acquis, puis le sien.
      const menuRight = p.href.startsWith("/administratif/") ? "compliance.view" : guard;
      if (guard) expect([p.permission, menuRight], p.href).toContain(guard);
    }
  });

  it("« acompte » ne propose plus « Mon compte » à côté de la vraie page", () => {
    const weak = searchPages([menu.at(-1)!], "acompte");
    expect(weak).toMatchObject({ weak: true });
    expect(
      withSettings(
        searchPages(menu, "acompte", () => true),
        { ...weak!, key: "reglages" },
        [],
      ),
    ).toHaveLength(1);
  });
});
