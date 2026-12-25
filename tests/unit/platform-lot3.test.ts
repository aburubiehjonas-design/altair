import { describe, expect, it } from "vitest";
import { countClientFilters } from "@/lib/platform/client-filters";
import { founderSummary } from "@/lib/platform/founder-summary";
import { HELP_GROUP, filterSwitchGroups, type SwitchGroup } from "@/components/shell/org-switcher-groups";

// Audit admin lot 3 « Ranger » (AD-16, AD-19). Données fictives.
const now = new Date("2026-12-17T12:00:00Z");
const org = (o: Partial<Parameters<typeof founderSummary>[0][number]>) => ({
  kind: "production" as const,
  createdAt: new Date("2026-11-01T10:00:00Z"),
  suspendedAt: null,
  closureRequestedAt: null,
  establishments: 1,
  modulePacks: [] as string[],
  ...o,
});

describe("accueil du fondateur (AD-16)", () => {
  it("compte seulement les vrais restaurants : ni démo ni compte ALTAIR", () => {
    const s = founderSummary(
      [
        org({ establishments: 2, modulePacks: ["haccp", "rh"] }),
        org({ createdAt: new Date("2026-12-15T08:00:00Z"), modulePacks: ["haccp"] }),
        org({ suspendedAt: new Date("2026-12-01T08:00:00Z"), modulePacks: ["achats", "inconnu"] }),
        org({ kind: "demo", createdAt: now, establishments: 5, modulePacks: ["haccp"] }),
        org({ kind: "test", createdAt: now, modulePacks: ["rh"] }),
      ],
      now,
    );
    expect(s).toMatchObject({ restaurants: 3, establishments: 4, suspended: 1, newThisWeek: 1 });
    expect(s.modules.map((m) => [m.code, m.count])).toEqual([
      ["haccp", 2],
      ["achats", 1],
      ["rh", 1],
    ]);
    expect(s.modules[0]!.label).toBeTruthy();
  });

  it("suppression prévue : comptée à part des suspendus, comme les pastilles de la liste (C14-108)", () => {
    const list = [
      org({ suspendedAt: now }),
      org({ suspendedAt: now, closureRequestedAt: now }),
      org({ closureRequestedAt: now }),
    ];
    const chips = countClientFilters(list, now);
    expect(founderSummary(list, now)).toMatchObject({ suspended: chips.suspendus, closing: chips.suppression });
    expect(chips).toMatchObject({ suspendus: 1, suppression: 2 });
  });

  it("aucun client : des zéros, aucun module", () => {
    expect(founderSummary([], now)).toEqual({
      restaurants: 0,
      establishments: 0,
      suspended: 0,
      closing: 0,
      newThisWeek: 0,
      modules: [],
    });
  });

  it("un module en double sur un client ne compte qu'une fois", () => {
    expect(founderSummary([org({ modulePacks: ["haccp", "haccp"] })], now).modules).toEqual([
      { code: "haccp", label: expect.any(String), count: 1 },
    ]);
  });
});

describe("sélecteur « Aider un restaurant » (AD-19)", () => {
  const groups: SwitchGroup[] = [
    { label: "Mon compte", options: [{ id: "me", label: "ALTAIR" }] },
    {
      label: HELP_GROUP,
      options: [
        { id: "a", label: "Bistrot des Lilas · Lyon" },
        { id: "b", label: "Café du Port" },
        { id: "c", label: "La Table d'Anna (indisponible)", disabled: true },
      ],
    },
  ];
  it("libellé clair", () => expect(HELP_GROUP).toBe("Aider un restaurant"));
  it("sans recherche : tout reste", () => expect(filterSwitchGroups(groups, "  ", "me")).toEqual(groups));
  it("filtre les restaurants seulement, sans accents ni majuscules ; « Mon compte » reste", () => {
    const r = filterSwitchGroups(groups, "cafe", "me");
    expect(r[0]!.options.map((o) => o.id)).toEqual(["me"]);
    expect(r[1]!.options.map((o) => o.id)).toEqual(["b"]);
  });
  it("apostrophe du clavier et espaces doublés : le restaurant est trouvé (C14-124)", () => {
    const g: SwitchGroup[] = [{ label: HELP_GROUP, options: [{ id: "x", label: "L’Atelier d’Essai" }] }];
    for (const tape of ["l'atelier", "L’atelier", "atelier  d'essai"])
      expect(filterSwitchGroups(g, tape, "me")[0]?.options.map((o) => o.id)).toEqual(["x"]);
  });
  it("aucun résultat : le groupe disparaît", () => {
    expect(filterSwitchGroups(groups, "zzz", "me").map((g) => g.label)).toEqual(["Mon compte"]);
  });
  it("le restaurant ouvert reste toujours dans la liste", () => {
    expect(filterSwitchGroups(groups, "zzz", "a")[1]!.options.map((o) => o.id)).toEqual(["a"]);
  });
});
