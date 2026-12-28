import { describe, expect, it } from "vitest";
import {
  PERMISSIONS,
  ROLES,
  ROLE_LABEL,
  assertPermission,
  effectivePermissions,
  hasPermission,
  memberSubject,
  PermissionDeniedError,
} from "@/lib/auth/permissions";
import { PERMISSION_GROUPS } from "@/lib/auth/permission-catalog";
import { normalizeCustom } from "@/lib/services/account/members-droits";

describe("rôles ALTAIR (v0.95)", () => {
  it("les rôles demandés existent avec des libellés en français", () => {
    expect(ROLE_LABEL.staff).toBe("Salarié");
    expect(ROLE_LABEL.manager).toBe("Responsable");
    expect(ROLE_LABEL.director).toBe("Directeur");
    expect(ROLE_LABEL.owner).toBe("Propriétaire");
    expect(ROLE_LABEL.rh).toBe("RH et planning");
    expect(ROLE_LABEL.controller).toBe("Contrôleur de gestion");
    expect(ROLE_LABEL.purchasing).toBe("Achats");
    for (const r of ROLES) expect(ROLE_LABEL[r]).toBeTruthy();
  });
  it("RH : équipe, données sensibles et pointeuse, sans finances ni achats", () => {
    for (const p of ["team.view", "team.manage", "team.sensitive", "clock.view", "clock.manage"] as const)
      expect(hasPermission("rh", p)).toBe(true);
    for (const p of ["finance.view", "sales.view", "purchases.view", "bank.view", "members.manage"] as const)
      expect(hasPermission("rh", p)).toBe(false);
  });
  it("contrôleur de gestion : chiffres en lecture, ne gère ni l'équipe ni les achats", () => {
    for (const p of [
      "finance.view",
      "sales.view",
      "purchases.view",
      "stock.view",
      "bank.view",
      "budget.manage",
      "reports.manage",
    ] as const)
      expect(hasPermission("controller", p)).toBe(true);
    for (const p of ["team.manage", "team.sensitive", "purchases.manage", "bank.manage", "members.manage"] as const)
      expect(hasPermission("controller", p)).toBe(false);
  });
  it("achats : commandes, stocks et fiches, sans finances ni équipe", () => {
    for (const p of ["purchases.view", "purchases.manage", "stock.manage", "recipes.manage"] as const)
      expect(hasPermission("purchasing", p)).toBe(true);
    for (const p of ["finance.view", "bank.view", "team.view", "members.manage"] as const)
      expect(hasPermission("purchasing", p)).toBe(false);
  });
  it("chaque permission a un libellé dans le catalogue, une seule fois", () => {
    const codes = PERMISSION_GROUPS.flatMap((g) => g.items.map((i) => i.code));
    expect(new Set(codes).size).toBe(codes.length);
    expect([...codes].sort()).toEqual([...PERMISSIONS].sort());
  });
});

describe("accès personnalisés par personne", () => {
  it("ajouts et retraits s'appliquent au rôle ; le propriétaire garde tout", () => {
    const set = effectivePermissions("manager", ["bank.view"], ["marketing.manage"]);
    expect(set.has("bank.view")).toBe(true);
    expect(set.has("marketing.manage")).toBe(false);
    expect(set.has("team.manage")).toBe(true);
    expect(effectivePermissions("owner", [], ["members.manage"]).has("members.manage")).toBe(true);
    expect(effectivePermissions("staff", ["inconnu.droit"]).has("inconnu.droit" as never)).toBe(false);
  });
  it("le contexte d'accès applique les droits personnalisés", () => {
    const subj = memberSubject({
      role: "manager",
      permissionsAdded: ["bank.view"],
      permissionsRemoved: ["team.manage"],
    });
    const ctx = { userId: "u", organizationId: "o", establishmentIds: null, ...subj };
    expect(hasPermission(ctx, "bank.view")).toBe(true);
    expect(() => assertPermission(ctx, "team.manage")).toThrow(PermissionDeniedError);
    expect(memberSubject({ role: "manager", permissionsAdded: [], permissionsRemoved: [] }).permissions).toBeNull();
    expect(hasPermission({ role: "owner", permissions: new Set() }, "members.manage")).toBe(true);
  });
  it("normalisation : on n'ajoute que ce que le rôle n'a pas, on ne retire que ce qu'il a", () => {
    expect(
      normalizeCustom("manager", ["team.manage", "bank.view", "bank.view", "x.y"], ["bank.manage", "marketing.manage"]),
    ).toEqual({ added: ["bank.view"], removed: ["marketing.manage"] });
  });
});
