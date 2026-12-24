import { describe, expect, it } from "vitest";
import { openSearchGroups } from "@/lib/search/visible";
import { dayGroup, typedDay } from "@/lib/search/days";

// Audit 360°, chantier 08, tour 15 : une date tapée dans la recherche ouvre la journée.
const TODAY = "2026-12-24";

describe("recherche › date tapée", () => {
  it.each([
    ["23/12/2026", "2026-12-23"],
    ["23.12.26", "2026-12-23"],
    ["2026-12-23", "2026-12-23"],
    ["Mercredi 23 décembre", "2026-12-23"],
    ["1er août 2025", "2025-08-01"],
    ["3 janv.", "2027-01-03"],
    ["hier", "2026-12-23"],
    ["Aujourd’hui", TODAY],
    ["après-demain", "2026-12-26"],
    ["29/02", "2028-02-29"],
  ])("%s", (q, day) => expect(typedDay(q, q === "29/02" ? "2027-12-24" : TODAY)).toBe(day));

  it("sans année, la date la plus proche : le 3 janvier, « 28/12 » est l'an dernier", () => {
    expect(typedDay("28/12", "2027-01-03")).toBe("2026-12-28");
  });

  it.each(["31/02/2026", "12,50", "12/50", "0123456789", "lot 12/12", "12", "3 sel", "FA-12-12", "constructor"])(
    "« %s » n'est pas une date",
    (q) => expect(typedDay(q, TODAY)).toBeNull(),
  );

  it("les liens suivent les droits ; un jour à venir n'ouvre que le planning", () => {
    const all = dayGroup("1/12", TODAY, () => true)!;
    expect(all.label).toBe("Mardi 1er décembre 2026");
    expect(all.items.map((i) => i.href)).toEqual([
      "/finance/mon-argent?from=2026-12-01&to=2026-12-01",
      "/planning?semaine=2026-11-30&vue=jour&jour=2026-12-01",
      "/pointeuse/emargement?d=2026-12-01",
      "/haccp/historique?from=2026-12-01&to=2026-12-01",
    ]);
    expect(dayGroup("demain", TODAY, () => true)!.items.map((i) => i.title)).toEqual(["Planning du jour"]);
    expect(dayGroup("hier", TODAY, (p) => p === "haccp.view")!.items).toHaveLength(1);
    expect(dayGroup("hier", TODAY, () => false)).toBeNull();
  });

  it("la journée passe avant tout, et une simple ressemblance disparaît", () => {
    const item = { id: "x", title: "x", detail: "", href: "/fichiers" };
    const other = (key: string, weak: boolean) => ({ key, label: key, items: [item], weak });
    const groups = [other("pages", true), other("tickets", false), dayGroup("hier", TODAY, () => true)!];
    expect(openSearchGroups(groups, null, true).map((g) => g.key)).toEqual(["jour", "tickets"]);
    expect(openSearchGroups(groups.slice(0, 2), null, true)).toHaveLength(2);
  });
});
