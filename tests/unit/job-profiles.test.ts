import { describe, expect, it } from "vitest";
import { PERMISSIONS, ROLE_PERMISSIONS } from "@/lib/auth/permissions";
import { JOB_PROFILES, profilePermissions } from "@/lib/auth/job-profiles";

describe("Profils métier (MET-011)", () => {
  it("accès connus, codes uniques, aucun droit de direction ajouté", () => {
    expect(new Set(JOB_PROFILES.map((p) => p.code)).size).toBe(JOB_PROFILES.length);
    const known = new Set<string>(PERMISSIONS);
    for (const p of JOB_PROFILES) {
      for (const x of [...p.add, ...p.remove]) expect(known.has(x), `${p.code} ${x}`).toBe(true);
      for (const x of p.remove) expect(ROLE_PERMISSIONS[p.role], `${p.code} retire ${x} absent du rôle`).toContain(x);
      for (const x of p.add) expect(ROLE_PERMISSIONS[p.role], `${p.code} ajoute ${x} déjà dans le rôle`).not.toContain(x);
      const granted = profilePermissions(p);
      for (const x of ["members.manage", "structure.manage", "connect.manage", "audit.view"] as const) expect(granted, `${p.code}`).not.toContain(x);
    }
  });
  it("le commis ne compte pas la caisse ; le marketing ne voit pas la finance", () => {
    expect(profilePermissions(JOB_PROFILES.find((p) => p.code === "commis")!)).not.toContain("cash.count");
    const mk = profilePermissions(JOB_PROFILES.find((p) => p.code === "marketing")!);
    expect(mk).toContain("marketing.manage");
    expect(mk).not.toContain("finance.view");
  });
});
