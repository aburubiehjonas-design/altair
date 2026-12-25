import { describe, expect, it } from "vitest";
import { JOB_PROFILES, profilePermissions } from "@/lib/auth/job-profiles";
import { viewNeededBy, withoutOrphans } from "@/lib/auth/permission-catalog";
import { ROLES, ROLE_PERMISSIONS } from "@/lib/auth/permissions";

// Audit 360° C11-075 : « gérer » sans « voir » fermait des pages entières à la personne.
describe("droits liés", () => {
  it("un geste a besoin du « Voir » de sa famille", () => {
    expect(viewNeededBy("stock.manage")).toBe("stock.view");
    expect(viewNeededBy("haccp.record")).toBe("haccp.view");
    expect(viewNeededBy("stock.view")).toBeNull();
    expect(viewNeededBy("members.manage")).toBeNull();
    expect(viewNeededBy("clock.kiosk")).toBeNull();
  });
  it("retire les gestes orphelins, n'ajoute rien", () => {
    expect([...withoutOrphans(["stock.manage", "purchases.view", "purchases.manage"])]).toEqual([
      "purchases.view",
      "purchases.manage",
    ]);
  });
  it.each(ROLES)("le rôle %s garde tous ses droits", (r) => {
    expect(withoutOrphans(ROLE_PERMISSIONS[r]).size).toBe(new Set(ROLE_PERMISSIONS[r]).size);
  });
  it.each(JOB_PROFILES.map((p) => [p.code, p] as const))("le profil %s garde tous ses droits", (_c, p) => {
    const all = new Set<string>(profilePermissions(p));
    expect(withoutOrphans(all)).toEqual(all);
  });
});
