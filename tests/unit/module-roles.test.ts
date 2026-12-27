import { describe, expect, it } from "vitest";
import {
  MODULE_ROLES,
  accessGap,
  describeModuleRoles,
  moduleRolesOf,
  normalizeModuleRoles,
  permissionsForModuleRoles,
} from "@/lib/auth/module-roles";
import { ROLE_PERMISSIONS, hasPermission, memberSubject, type AccessContext } from "@/lib/auth/permissions";
import { isReadPermission } from "@/lib/auth/job-profiles";
import { PACK_CODES } from "@/lib/modules/packs";
import { navigationFor } from "@/lib/shell/navigation";
import { viewFor } from "@/lib/modules/packs";

const ctxFor = (added: string[]): AccessContext => {
  const s = memberSubject({ role: "module", permissionsAdded: added });
  return {
    organizationId: "o",
    userId: "u",
    role: "module",
    establishmentIds: null,
    permissions: s.permissions,
  } as unknown as AccessContext;
};

describe("rôles par module (v0.251)", () => {
  it("un rôle par module de chaque pack, le rôle de base n'a aucun droit", () => {
    expect(MODULE_ROLES.map((d) => d.code).sort()).toEqual([...PACK_CODES].sort());
    expect(ROLE_PERMISSIONS.module).toEqual([]);
  });

  it("« Lecture seule » ne donne que des droits de lecture, « modification » contient la lecture", () => {
    for (const d of MODULE_ROLES) {
      expect(d.read.every(isReadPermission)).toBe(true);
      expect(d.read.every((p) => d.edit.includes(p))).toBe(true);
      expect(d.edit.some((p) => !isReadPermission(p))).toBe(true);
    }
  });

  it("aucun rôle par module ne donne un droit de direction", () => {
    const all = permissionsForModuleRoles({ haccp: "modification", rh: "modification", achats: "modification" });
    for (const p of [
      "members.manage",
      "structure.manage",
      "connect.manage",
      "finance.view",
      "dashboard.view",
      "bank.view",
    ] as const)
      expect(all).not.toContain(p);
  });

  it("rôle Finance (v0.445) : finances et banque, jamais l'administration du compte ni la connexion des logiciels", () => {
    const all = permissionsForModuleRoles({ finance: "modification" });
    expect(all).toEqual(expect.arrayContaining(["finance.view", "bank.view"]));
    for (const p of ["members.manage", "structure.manage", "connect.manage", "dashboard.view"] as const)
      expect(all).not.toContain(p);
  });

  it("rôle Finance (C08-080) : les charges sont lues aussi, sans être modifiées ; un membre invité avant les reçoit", () => {
    for (const niveau of ["lecture", "modification"] as const) {
      const droits = permissionsForModuleRoles({ finance: niveau });
      expect(droits).toContain("expenses.view");
      for (const p of ["expenses.create", "expenses.delete"] as const) expect(droits).not.toContain(p);
      // Ce que la base contient pour un membre déjà invité.
      const avant = droits.filter((p) => p !== "expenses.view");
      expect(hasPermission(ctxFor(avant), "expenses.view")).toBe(true);
      expect(moduleRolesOf({ permissionsAdded: avant })).toEqual({ finance: niveau });
    }
    expect(hasPermission(ctxFor(permissionsForModuleRoles({ achats: "modification" })), "expenses.view")).toBe(false);
  });

  it("valeurs inconnues ignorées, « aucun » retiré", () => {
    expect(normalizeModuleRoles({ haccp: "lecture", rh: "aucun", achats: "tout", compta: "modification" })).toEqual({
      haccp: "lecture",
    });
    expect(normalizeModuleRoles({ finance: "lecture" })).toEqual({ finance: "lecture" });
    expect(normalizeModuleRoles(null)).toEqual({});
  });

  it("aller-retour droits ↔ niveaux, et libellés", () => {
    const roles = { haccp: "modification", achats: "lecture" } as const;
    expect(moduleRolesOf({ permissionsAdded: permissionsForModuleRoles(roles) })).toEqual(roles);
    expect(describeModuleRoles(roles).map((r) => r.label)).toEqual([
      "HACCP · lecture et modification",
      "Achats · lecture",
    ]);
  });

  it("le menu ne propose que les modules donnés, et la lecture seule n'écrit pas", () => {
    const ctx = ctxFor(permissionsForModuleRoles({ haccp: "modification", achats: "lecture" }));
    const nav = navigationFor(ctx, { hasEmployee: false, view: viewFor(["haccp", "rh", "achats"]) });
    expect(nav.modules).toContain("achats");
    expect(nav.modules).not.toContain("planning");
    expect(nav.modules).not.toContain("rh");
    expect(nav.modules).not.toContain("administration");
    // Compte sans tableau de bord : l'HACCP est dans l'espace personnel ou dans les modules, jamais absent.
    expect(nav.personal.includes("/haccp") || nav.modules.includes("haccp")).toBe(true);
    expect(hasPermission(ctx, "haccp.record")).toBe(true);
    expect(hasPermission(ctx, "purchases.view")).toBe(true);
    expect(hasPermission(ctx, "purchases.manage")).toBe(false);
    expect(hasPermission(ctx, "team.view")).toBe(false);
  });
});

describe("écart avec le rôle (C12-269, C12-271)", () => {
  const achats = permissionsForModuleRoles({ achats: "lecture" });

  it("les droits des modules ne sont pas des ajouts", () => {
    expect(accessGap("module", achats, [])).toEqual({ base: achats, added: [], removed: [] });
    expect(accessGap("module", [...achats, "bank.view"], []).added).toEqual(["bank.view"]);
    // Finance donné avant le 24/12/2026 : la lecture des charges, ajoutée d'office, n'est pas un retrait.
    const finance = permissionsForModuleRoles({ finance: "lecture" });
    const ancien = finance.filter((p) => p !== "expenses.view");
    expect(accessGap("module", ancien, [])).toEqual({ base: finance, added: [], removed: [] });
  });

  it("un rôle complet garde ses ajouts et ses retraits", () => {
    const gap = accessGap("manager", ["bank.view"], ["stock.view"]);
    expect(gap).toEqual({ base: ROLE_PERMISSIONS.manager, added: ["bank.view"], removed: ["stock.view"] });
    expect(accessGap("owner", null, null)).toMatchObject({ added: [], removed: [] });
  });
});
