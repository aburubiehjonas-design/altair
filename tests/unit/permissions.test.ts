import { describe, expect, it } from "vitest";
import { ROLES, PERMISSIONS, hasPermission, assertPermission, assertEstablishment, PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";

const ctx = (role: AccessContext["role"], est: string[] | null = null): AccessContext => ({ userId: "u", organizationId: "o", role, establishmentIds: est });

describe("RBAC", () => {
  it("propriétaire et admin ont toutes les permissions", () => {
    for (const p of PERMISSIONS) { expect(hasPermission("owner", p)).toBe(true); expect(hasPermission("admin", p)).toBe(true); }
  });
  it("lecture seule ne peut rien modifier", () => {
    for (const p of PERMISSIONS.filter((p) => /import|create|delete|manage/.test(p))) expect(hasPermission("viewer", p)).toBe(false);
  });
  it("seuls owner/admin gèrent les membres et la structure", () => {
    for (const r of ROLES) {
      expect(hasPermission(r, "members.manage")).toBe(r === "owner" || r === "admin");
      expect(hasPermission(r, "structure.manage")).toBe(r === "owner" || r === "admin");
    }
  });
  it("le gérant ne peut pas supprimer de charges", () => {
    expect(() => assertPermission(ctx("manager"), "expenses.delete")).toThrow(PermissionDeniedError);
    expect(() => assertPermission(ctx("accountant"), "expenses.delete")).not.toThrow();
  });
  it("un employé n'accède à aucune donnée financière", () => {
    expect(hasPermission("staff", "finance.view")).toBe(false);
    expect(hasPermission("staff", "dashboard.view")).toBe(false);
  });
  it("le compte Cuisine ne voit que l'HACCP, les tâches, les pannes, la borne de pointage et la boîte à idées", () => {
    const allowed = PERMISSIONS.filter((p) => hasPermission("cuisine", p));
    expect(allowed.sort()).toEqual(["clock.kiosk", "feedback.use", "haccp.record", "haccp.view", "logbook.use", "maintenance.report", "maintenance.view", "tasks.do", "tasks.view"]);
  });
  it("pointeuse : seuls direction et gérants corrigent ; un employé n'ouvre pas la borne", () => {
    expect(hasPermission("manager", "clock.manage")).toBe(true);
    expect(hasPermission("chef", "clock.manage")).toBe(false);
    expect(hasPermission("accountant", "clock.view")).toBe(true);
    expect(hasPermission("staff", "clock.kiosk")).toBe(false);
  });
  it("restreint l'accès par établissement", () => {
    expect(() => assertEstablishment(ctx("manager", ["e1"]), "e2")).toThrow(/établissement/);
    expect(() => assertEstablishment(ctx("manager", ["e1"]), "e1")).not.toThrow();
    expect(() => assertEstablishment(ctx("manager", null), "e2")).not.toThrow();
  });
  it("investissements : direction seule à modifier, comptable en lecture", () => {
    expect(hasPermission("director", "investments.manage")).toBe(true);
    expect(hasPermission("accountant", "investments.view")).toBe(true);
    expect(hasPermission("accountant", "investments.manage")).toBe(false);
    for (const r of ["manager", "chef", "staff", "cuisine", "viewer"] as const) expect(hasPermission(r, "investments.view")).toBe(false);
  });
  it("automatisations : réservées à la direction", () => {
    expect(hasPermission("director", "automations.manage")).toBe(true);
    for (const r of ["manager", "accountant", "chef", "staff", "cuisine", "viewer"] as const) expect(hasPermission(r, "automations.manage")).toBe(false);
  });
  it("conformité (v0.86) : ni employé, ni cuisine, ni chef ; lecture seule et comptable en consultation", () => {
    for (const r of ["staff", "cuisine", "chef"] as const) {
      expect(hasPermission(r, "compliance.view")).toBe(false);
      expect(hasPermission(r, "compliance.manage")).toBe(false);
    }
    for (const r of ["viewer", "accountant"] as const) {
      expect(hasPermission(r, "compliance.view")).toBe(true);
      expect(hasPermission(r, "compliance.manage")).toBe(false);
    }
    for (const r of ["owner", "admin", "director", "manager"] as const) expect(hasPermission(r, "compliance.manage")).toBe(true);
  });
  it("coffre et RGPD (v0.87) : accès restreint pour direction et comptable, registre RGPD pour la direction seulement", () => {
    for (const r of ROLES) {
      expect(hasPermission(r, "documents.sensitive")).toBe(["owner", "admin", "director", "accountant"].includes(r));
      expect(hasPermission(r, "privacy.view")).toBe(["owner", "admin", "director"].includes(r));
      expect(hasPermission(r, "privacy.manage")).toBe(["owner", "admin", "director"].includes(r));
    }
  });
});

describe("V2 §9 : matrice des accès et exports", () => {
  it("chaque droit figure une fois dans la matrice (module × action)", async () => {
    const { matrixCodes } = await import("@/lib/auth/permission-catalog");
    const codes = matrixCodes();
    expect(new Set(codes).size).toBe(codes.length);
    expect([...codes].sort()).toEqual([...PERMISSIONS].sort());
  });
  it("l'export est un droit à part, donné par défaut à qui avait déjà l'accès, jamais au compte de cuisine partagé", async () => {
    const { EXPORT_GATES, ROLE_PERMISSIONS } = await import("@/lib/auth/permissions");
    for (const [exp, gate] of Object.entries(EXPORT_GATES)) {
      for (const role of Object.keys(ROLE_PERMISSIONS) as (keyof typeof ROLE_PERMISSIONS)[]) {
        if (role === "cuisine") expect(hasPermission(role, exp as never)).toBe(false);
        else expect(hasPermission(role, exp as never)).toBe(hasPermission(role, gate as never));
      }
    }
    // Un membre à qui le propriétaire retire l'export garde la consultation.
    const { effectivePermissions } = await import("@/lib/auth/permissions");
    const p = effectivePermissions("manager", [], ["haccp.export"]);
    expect(p.has("haccp.view")).toBe(true);
    expect(p.has("haccp.export")).toBe(false);
  });
  it("périmètre par service : insensible à la casse, vide = tous", async () => {
    const { canAccessTeam } = await import("@/lib/auth/permissions");
    expect(canAccessTeam({ teams: null }, "Salle")).toBe(true);
    expect(canAccessTeam({ teams: [] }, "Salle")).toBe(true);
    expect(canAccessTeam({ teams: ["salle"] }, " Salle ")).toBe(true);
    expect(canAccessTeam({ teams: ["Salle"] }, "Cuisine")).toBe(false);
    expect(canAccessTeam({ teams: ["Salle"] }, null)).toBe(false);
  });
});
