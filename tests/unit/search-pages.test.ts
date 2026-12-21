import { describe, expect, it } from "vitest";
import { nearWord, searchKey, searchPages } from "@/lib/search/pages";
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
