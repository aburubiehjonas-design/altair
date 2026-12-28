/** Audit rôles et réglages du 21/12/2026 (RO-03, RO-04, RO-10) : lecture des rôles module par module. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ROLE_PERMISSIONS } from "@/lib/auth/permissions";
import { moduleAccessOf } from "@/lib/auth/module-roles";
import { sensitiveAdded } from "@/lib/auth/permission-catalog";
import { GRANTABLE_ROLES } from "@/lib/services/account/members-commun";

const lvl = (role: keyof typeof ROLE_PERMISSIONS) =>
  Object.fromEntries(moduleAccessOf(new Set(ROLE_PERMISSIONS[role])).map((m) => [m.code, m.level]));

describe("ce que donne un rôle complet, module par module", () => {
  it("propriétaire : tout en modification ; lecture seule : jamais de modification", () => {
    expect(Object.values(lvl("owner")).every((l) => l === "modification")).toBe(true);
    expect(Object.values(lvl("viewer")).some((l) => l.startsWith("modification"))).toBe(false);
  });
  it("Responsable : RH modifié en partie (pas de données sensibles), Achats en modification", () => {
    expect(lvl("manager").rh).toBe("modification_partielle");
    expect(lvl("manager").haccp).toBe("modification");
  });
  it("Cuisine partagé : HACCP, rien en Finance ni en Marketing", () => {
    expect(lvl("cuisine").haccp).not.toBe("aucun");
    expect(lvl("cuisine").finance).toBe("aucun");
    expect(lvl("cuisine").marketing).toBe("aucun");
  });
  it("un rôle donnable a sa règle d'affichage dans roles.css (résumé du rôle choisi)", () => {
    const css = readFileSync("src/app/(app)/administration/roles.css", "utf8");
    for (const r of GRANTABLE_ROLES)
      expect(css, r).toContain(`option[value="${r}"]:checked) [data-role-summary-for="${r}"]`);
  });
  it("un droit partagé entre modules ne fait pas « en partie » ailleurs (Achats seul : rien en Finance)", () => {
    const m = Object.fromEntries(
      moduleAccessOf(new Set(["purchases.view", "stock.view", "recipes.view"])).map((x) => [x.code, x.level]),
    );
    expect(m.achats).toBe("lecture");
    expect(m.finance).toBe("aucun");
  });
  it("les droits sensibles ajoutés sont nommés", () => {
    expect(sensitiveAdded(["members.manage", "haccp.view"])).toEqual(["Gérer les membres et leurs rôles"]);
  });
});
