import { describe, expect, it } from "vitest";
import {
  ROLE_PERMISSIONS,
  effectivePermissions,
  hasPermission,
  memberSubject,
  type AccessContext,
} from "@/lib/auth/permissions";
import {
  OFFERED_PARTS,
  accessForParts,
  formParts,
  describeParts,
  isPlanningOnly,
  partsOfKind,
  partsOfMembership,
  visibleParts,
} from "@/lib/team/access-parts";
import { appsForPart } from "@/lib/team/app-install";
import { landingFor } from "@/lib/shell/navigation";
import { taskCounters, type DailyGrid } from "@/lib/services/haccp/haccp-daily";

describe("Accès salarié par cases cumulables", () => {
  it("les anciens types restent identiques (aucun droit personnalisé)", () => {
    for (const kind of ["staff", "cuisine", "rh"] as const) {
      const a = accessForParts(partsOfKind(kind));
      expect(a.role).toBe(kind);
      expect(a.added).toEqual([]);
      expect(a.removed).toEqual([]);
      expect(partsOfMembership({ role: kind })).toEqual(partsOfKind(kind));
    }
  });

  it("combinaisons : RH + HACCP, Espace sans HACCP, les trois", () => {
    const rhHaccp = accessForParts(["rh", "haccp"]);
    expect(rhHaccp.role).toBe("rh");
    expect(rhHaccp.added).toEqual(expect.arrayContaining(["haccp.view", "haccp.record", "tasks.do", "logbook.use"]));
    expect(rhHaccp.added).not.toContain("cash.count");
    const subject = memberSubject({
      role: rhHaccp.role,
      permissionsAdded: rhHaccp.added,
      permissionsRemoved: rhHaccp.removed,
    });
    expect(hasPermission(subject, "team.manage")).toBe(true);
    expect(hasPermission(subject, "haccp.record")).toBe(true);
    expect(hasPermission(subject, "finance.view")).toBe(false);
    expect(partsOfMembership({ role: "rh", permissionsAdded: rhHaccp.added })).toEqual(["haccp", "rh"]);

    const espace = accessForParts(["espace"]);
    expect(espace).toMatchObject({ role: "staff", added: [], removed: ["haccp.record", "haccp.view"] });
    expect(partsOfMembership({ role: "staff", permissionsRemoved: espace.removed })).toEqual(["espace"]);

    const all = accessForParts(["haccp", "espace", "rh"]);
    expect(all.role).toBe("rh");
    const p = effectivePermissions("rh", all.added, all.removed);
    for (const perm of [...ROLE_PERMISSIONS.rh, "self.view", "haccp.record", "cash.count"] as const)
      expect(p.has(perm)).toBe(true);
    expect(partsOfMembership({ role: "rh", permissionsAdded: all.added })).toEqual(["espace", "haccp", "rh"]);
    expect(describeParts(["espace", "haccp", "rh"])).toBe("Espace salarié + HACCP + RH et planning");
  });

  it("au moins une case ; rôles de responsable non concernés", () => {
    expect(() => accessForParts([])).toThrow(/au moins/);
    expect(() => accessForParts(["inconnu"])).toThrow(/au moins/);
    expect(partsOfMembership({ role: "manager" })).toBeNull();
  });
});

describe("Accès salarié par modules exacts (v0.337)", () => {
  const subjectOf = (parts: string[]) => {
    const a = accessForParts(parts);
    return {
      a,
      subject: {
        userId: "u",
        organizationId: "o",
        establishmentIds: [],
        ...memberSubject({ role: a.role, permissionsAdded: a.added, permissionsRemoved: a.removed }),
      } as AccessContext,
    };
  };

  it("chaque module seul ne donne que ses droits, et se relit tel quel", () => {
    const cases: [string, string[], string[]][] = [
      [
        "pointeuse",
        ["clock.view", "clock.kiosk"],
        ["self.view", "haccp.view", "team.view", "purchases.view", "marketing.view", "cash.count"],
      ],
      [
        "commande",
        ["purchases.view", "purchases.manage", "stock.view", "stock.manage", "recipes.view"],
        ["purchases.cancel", "self.view", "haccp.view", "team.view", "marketing.view", "cash.count"],
      ],
      [
        "marketing",
        ["marketing.view", "marketing.manage"],
        ["self.view", "haccp.view", "purchases.view", "team.view", "cash.count"],
      ],
    ];
    for (const [part, yes, no] of cases) {
      const { a, subject } = subjectOf([part]);
      expect(a.role).toBe("staff");
      for (const p of yes) expect(hasPermission(subject, p as never)).toBe(true);
      for (const p of no) expect(hasPermission(subject, p as never)).toBe(false);
      expect(partsOfMembership({ role: a.role, permissionsAdded: a.added, permissionsRemoved: a.removed })).toEqual([
        part,
      ]);
    }
  });

  it("plusieurs modules cumulés : HACCP + Commande + Marketing + Mon planning", () => {
    const { a, subject } = subjectOf(["marketing", "haccp", "planning", "commande"]);
    expect(a.role).toBe("staff");
    for (const p of ["haccp.record", "purchases.manage", "marketing.manage", "self.view"] as const)
      expect(hasPermission(subject, p)).toBe(true);
    expect(hasPermission(subject, "cash.count")).toBe(false);
    expect(hasPermission(subject, "team.view")).toBe(false);
    expect(partsOfMembership({ role: a.role, permissionsAdded: a.added, permissionsRemoved: a.removed })).toEqual([
      "planning",
      "haccp",
      "commande",
      "marketing",
    ]);
    expect(isPlanningOnly(subject)).toBe(false);
  });

  it("RH comprend la pointeuse : pas de case Pointeuse à part ; RH + Commande relu", () => {
    const { a } = subjectOf(["rh", "pointeuse", "commande"]);
    expect(a.role).toBe("rh");
    expect(partsOfMembership({ role: a.role, permissionsAdded: a.added, permissionsRemoved: a.removed })).toEqual([
      "commande",
      "rh",
    ]);
  });

  it("chaque case a son application ; Marketing ouvre « Mes fichiers »", () => {
    expect(appsForPart("pointeuse").map((x) => x.path)).toEqual(["/pointeuse"]);
    expect(appsForPart("commande").map((x) => x.path)).toEqual(["/achats/accueil"]);
    expect(appsForPart("marketing").map((x) => x.path)).toEqual(["/mes-fichiers"]);
    expect(landingFor(subjectOf(["marketing"]).subject, { hasEmployee: true })).toBe("/mes-fichiers");
    expect(landingFor(subjectOf(["commande"]).subject, { hasEmployee: true })).toMatch(/^\/(achats|stocks)/);
  });

  it("cases proposées : modules ouverts pour l'organisation, plus les cases déjà cochées ; ancien Espace salarié jamais proposé", () => {
    expect(visibleParts([])).toEqual(["planning", "haccp", "pointeuse", "commande", "marketing", "rh"]);
    expect(visibleParts(["espace"])).not.toContain("espace");
    expect(formParts(["espace", "haccp"])).toEqual(["planning", "haccp"]);
    expect(visibleParts([], (p) => p === "/mes-fichiers")).not.toContain("marketing");
    expect(visibleParts(["marketing"], (p) => p === "/mes-fichiers")).toContain("marketing");
    expect(OFFERED_PARTS).not.toContain("espace");
  });
});

describe("Compteurs de l'accueil de la tablette HACCP", () => {
  it("aujourd'hui, semaine (depuis lundi), mois ; jours fermés et modules sans objectif exclus", () => {
    // Mercredi 2 décembre 2026 : lundi 30 novembre, mois de décembre.
    const days = ["2026-11-29", "2026-11-30", "2026-12-01", "2026-12-02"].map((day) => ({
      day,
      open: day !== "2026-12-01",
      today: day === "2026-12-02",
    }));
    const grid: DailyGrid = {
      days,
      rows: [
        {
          module: "temperatures",
          label: "",
          href: "",
          cells: [
            { done: 4, expected: 4 },
            { done: 2, expected: 4 },
            { done: 0, expected: 4 },
            { done: 5, expected: 4 },
          ],
        },
        {
          module: "tracabilite",
          label: "",
          href: "",
          cells: [
            { done: 3, expected: null },
            { done: 3, expected: null },
            { done: 3, expected: null },
            { done: 3, expected: null },
          ],
        },
      ],
    };
    expect(taskCounters(grid, "2026-12-02")).toEqual({
      today: { done: 4, expected: 4 },
      week: { done: 6, expected: 8 },
      month: { done: 4, expected: 4 },
    });
  });
});
