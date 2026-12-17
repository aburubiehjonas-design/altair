import { describe, expect, it } from "vitest";
import { PERMISSIONS, ROLE_PERMISSIONS } from "@/lib/auth/permissions";
import { JOB_PROFILES, isReadPermission, profilePermissions } from "@/lib/auth/job-profiles";

describe("Profils métier (MET-011)", () => {
  it("accès connus, codes uniques, aucun droit de direction ajouté", () => {
    expect(new Set(JOB_PROFILES.map((p) => p.code)).size).toBe(JOB_PROFILES.length);
    const known = new Set<string>(PERMISSIONS);
    for (const p of JOB_PROFILES) {
      for (const x of [...p.add, ...p.remove]) expect(known.has(x), `${p.code} ${x}`).toBe(true);
      for (const x of p.remove) expect(ROLE_PERMISSIONS[p.role], `${p.code} retire ${x} absent du rôle`).toContain(x);
      for (const x of p.add)
        expect(ROLE_PERMISSIONS[p.role], `${p.code} ajoute ${x} déjà dans le rôle`).not.toContain(x);
      const granted = profilePermissions(p);
      for (const x of ["members.manage", "structure.manage", "connect.manage", "audit.view"] as const)
        expect(granted, `${p.code}`).not.toContain(x);
    }
  });
  it("le commis ne compte pas la caisse ; le marketing ne voit pas la finance", () => {
    expect(profilePermissions(JOB_PROFILES.find((p) => p.code === "commis")!)).not.toContain("cash.count");
    const mk = profilePermissions(JOB_PROFILES.find((p) => p.code === "marketing")!);
    expect(mk).toContain("marketing.manage");
    expect(mk).not.toContain("finance.view");
  });
  it("un profil annoncé « ne modifie rien » n'a que des droits de lecture", () => {
    const ro = JOB_PROFILES.filter((p) => p.readOnly);
    expect(ro.map((p) => p.code)).toContain("paie");
    for (const p of ro) {
      const writes = profilePermissions(p).filter((x) => !isReadPermission(x));
      expect(writes, p.code).toEqual([]);
      expect(p.hint, p.code).toMatch(/ne modifie rien/);
    }
    // Inversement, aucun profil ne promet « ne modifie rien » sans être vérifié en lecture seule.
    for (const p of JOB_PROFILES.filter((x) => /ne modifie rien/.test(x.hint))) expect(p.readOnly, p.code).toBe(true);
    // « self.view » ouvre l'espace salarié, où l'on écrit : il n'est pas une lecture seule.
    expect(isReadPermission("self.view")).toBe(false);
    expect(profilePermissions(JOB_PROFILES.find((p) => p.code === "paie")!)).not.toContain("self.view");
  });
  it("le marketing n'a ni achats, ni devis, ni stock ; le maître d'hôtel n'a pas la borne de pointage", () => {
    const mk = profilePermissions(JOB_PROFILES.find((p) => p.code === "marketing")!);
    for (const x of ["purchases.view", "quotes.view", "stock.view", "recipes.view", "bank.view", "sales.view"] as const)
      expect(mk).not.toContain(x);
    expect(profilePermissions(JOB_PROFILES.find((p) => p.code === "maitre_hotel")!)).not.toContain("clock.kiosk");
    // Ce que l'indication promet est vrai : le réceptionnaire n'annule pas de facture d'achat.
    const rec = JOB_PROFILES.find((p) => p.code === "receptionnaire")!;
    expect(rec.hint).toMatch(/n'annule pas de facture d'achat/);
    expect(profilePermissions(rec)).not.toContain("purchases.cancel");
  });
});
