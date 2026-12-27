import { beforeEach, describe, expect, it, vi } from "vitest";
import { ROLE_PERMISSIONS, type AccessContext, type Role } from "@/lib/auth/permissions";

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`vers ${to}`);
  },
}));
vi.mock("@/lib/services/account/structure", () => ({ listEstablishments: async () => [] }));

import { loadScope } from "@/app/(app)/scope-data";

const compte = (role: Role): AccessContext => ({
  organizationId: "o",
  userId: "u",
  role,
  establishmentIds: [],
  permissions: new Set(ROLE_PERMISSIONS[role]),
});

/** Audit 360° chantier 08, tour 87 (C08-250) : une page de module ouverte sans restaurant menait au profil sans explication. */
describe("personne sans restaurant", () => {
  beforeEach(() => vi.clearAllMocks());
  it.each<[Role, string]>([
    ["owner", "/administration?vide=1"],
    ["manager", "/"],
    ["chef", "/"],
    ["rh", "/profil?vide=1"],
  ])("%s est conduit vers %s", async (role, to) => {
    await expect(loadScope(compte(role), {})).rejects.toThrow(`vers ${to}`);
  });
  it("l'accueil s'affiche quand même", async () => {
    expect(await loadScope(compte("chef"), {}, { allowEmpty: true })).toMatchObject({ establishmentIds: [] });
  });
});
