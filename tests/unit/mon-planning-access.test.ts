import { describe, expect, it } from "vitest";
import { effectivePermissions } from "@/lib/auth/permissions";
import { accessForParts, isPlanningOnly, partsOfMembership } from "@/lib/team/access-parts";
import { landingFor } from "@/lib/shell/navigation";
import { pathHidden } from "@/lib/modules/packs";

const ctxFor = (parts: string[]) => {
  const a = accessForParts(parts);
  return {
    userId: "u",
    organizationId: "o",
    role: a.role,
    establishmentIds: ["e"],
    permissions: effectivePermissions(a.role, a.added, a.removed),
  };
};

describe("Application salarié « Mon planning » (v0.235)", () => {
  it("la case « Mon planning » seule ne donne que le droit de voir son planning", () => {
    const a = accessForParts(["planning"]);
    expect(a.role).toBe("staff");
    expect([...a.permissions]).toEqual(["self.view"]);
    expect(partsOfMembership({ role: a.role, permissionsAdded: a.added, permissionsRemoved: a.removed })).toEqual([
      "planning",
    ]);
    expect(isPlanningOnly(ctxFor(["planning"]))).toBe(true);
  });

  it("Mon planning + HACCP : relu tel quel, et ce n'est plus un compte planning seul", () => {
    const a = accessForParts(["planning", "haccp"]);
    expect(a.permissions.has("haccp.record")).toBe(true);
    expect(a.permissions.has("cash.count")).toBe(false);
    expect(partsOfMembership({ role: a.role, permissionsAdded: a.added, permissionsRemoved: a.removed })).toEqual([
      "planning",
      "haccp",
    ]);
    expect(isPlanningOnly(ctxFor(["planning", "haccp"]))).toBe(false);
  });

  it("les autres accès ne sont jamais enfermés dans l'application", () => {
    for (const parts of [["espace"], ["espace", "haccp"], ["rh"], ["haccp"]])
      expect(isPlanningOnly(ctxFor(parts))).toBe(false);
    expect(isPlanningOnly({ userId: "u", organizationId: "o", role: "owner", establishmentIds: null })).toBe(false);
    expect(isPlanningOnly({ userId: "u", organizationId: "o", role: "staff", establishmentIds: null })).toBe(false);
  });

  it("arrivée sur l'application après connexion, jamais masquée par les packs", () => {
    expect(landingFor(ctxFor(["planning"]), { hasEmployee: true })).toBe("/mon-planning");
    expect(pathHidden("/mon-planning", { packs: [], sides: { finance: false, pilotage: false } } as never)).toBe(false);
  });
});
