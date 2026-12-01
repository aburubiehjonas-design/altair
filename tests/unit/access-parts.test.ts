import { describe, expect, it } from "vitest";
import { ROLE_PERMISSIONS, effectivePermissions, hasPermission, memberSubject } from "@/lib/auth/permissions";
import { accessForParts, describeParts, partsOfKind, partsOfMembership } from "@/lib/team/access-parts";
import { taskCounters, type DailyGrid } from "@/lib/services/haccp-daily";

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
    const subject = memberSubject({ role: rhHaccp.role, permissionsAdded: rhHaccp.added, permissionsRemoved: rhHaccp.removed });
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
    for (const perm of [...ROLE_PERMISSIONS.rh, "self.view", "messages.use", "haccp.record", "cash.count"] as const) expect(p.has(perm)).toBe(true);
    expect(partsOfMembership({ role: "rh", permissionsAdded: all.added })).toEqual(["espace", "haccp", "rh"]);
    expect(describeParts(["espace", "haccp", "rh"])).toBe("Espace salarié + HACCP + RH et planning");
  });

  it("au moins une case ; rôles de responsable non concernés", () => {
    expect(() => accessForParts([])).toThrow(/au moins/);
    expect(() => accessForParts(["inconnu"])).toThrow(/au moins/);
    expect(partsOfMembership({ role: "manager" })).toBeNull();
  });
});

describe("Compteurs de l'accueil de la tablette HACCP", () => {
  it("aujourd'hui, semaine (depuis lundi), mois ; jours fermés et modules sans objectif exclus", () => {
    // Mercredi 2 décembre 2026 : lundi 30 novembre, mois de décembre.
    const days = ["2026-11-29", "2026-11-30", "2026-12-01", "2026-12-02"].map((day) => ({ day, open: day !== "2026-12-01", today: day === "2026-12-02" }));
    const grid: DailyGrid = { days, rows: [
      { module: "temperatures", label: "", href: "", cells: [{ done: 4, expected: 4 }, { done: 2, expected: 4 }, { done: 0, expected: 4 }, { done: 5, expected: 4 }] },
      { module: "tracabilite", label: "", href: "", cells: [{ done: 3, expected: null }, { done: 3, expected: null }, { done: 3, expected: null }, { done: 3, expected: null }] },
    ] };
    expect(taskCounters(grid, "2026-12-02")).toEqual({ today: { done: 4, expected: 4 }, week: { done: 6, expected: 8 }, month: { done: 4, expected: 4 } });
  });
});
