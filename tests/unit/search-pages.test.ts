import { describe, expect, it } from "vitest";
import { searchKey, searchPages } from "@/lib/search/pages";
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
});
