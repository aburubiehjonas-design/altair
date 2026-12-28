import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ROLE_PERMISSIONS, type Permission } from "@/lib/auth/permissions";
import { sansModuleAffiche, type ModuleRoles } from "@/lib/auth/module-roles";
import { RoleScope } from "@/app/(app)/administration/members";
import { listMembers, updateMember } from "@/lib/services/account/members";
import { inviteMember } from "@/lib/services/account/members-invitations";
import { setModulePacks } from "@/lib/services/account/module-packs";
import { viewFor, type PackCode } from "@/lib/modules/packs";
import { landingFor } from "@/lib/shell/navigation";
import { pool } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

vi.mock("server-only", () => ({}));

afterAll(() => pool.end());

/** Ce que le navigateur enverrait pour les modules : cartes cochées et champs cachés. */
function envoye(roles: ModuleRoles, packs: readonly PackCode[]): Record<string, string> {
  const html = renderToStaticMarkup(
    <RoleScope prefix="t" ests={[]} packs={packs} role="module" moduleRoles={roles} all isOwner restricted={false} />,
  );
  const out: Record<string, string> = {};
  for (const [tag] of html.matchAll(/<input[^>]*name="mr_[^>]*>/g))
    if (tag.includes('type="hidden"') || tag.includes("checked"))
      out[/name="mr_(\w+)"/.exec(tag)![1]!] = /value="(\w+)"/.exec(tag)![1]!;
  return out;
}

describe("accès d'un membre à un module masqué", () => {
  let T: Awaited<ReturnType<typeof makeTenant>>;
  beforeAll(async () => {
    await resetTestDatabase();
    T = await makeTenant("Membre masque", "owner", ["haccp", "marketing"]);
  });

  it("changer son accès ne lui retire pas le module masqué (C07-186)", async () => {
    await inviteMember(T.ctx, {
      name: "Lou Test",
      email: `lou.${Date.now()}@example.test`,
      role: "module",
      moduleRoles: { haccp: "lecture", marketing: "modification" },
      allEstablishments: true,
    });
    const lou = async () => (await listMembers(T.ctx)).find((m) => m.name === "Lou Test")!;
    await setModulePacks(T.ctx, ["haccp"]);
    const m = await lou();
    const form = envoye(m.moduleRoles!, ["haccp"]);
    expect(form).toEqual({ haccp: "lecture", marketing: "modification" });
    await updateMember(T.ctx, m.id, {
      role: "module",
      moduleRoles: { ...form, haccp: "modification" },
      allEstablishments: true,
    });
    expect((await lou()).moduleRoles).toMatchObject({ haccp: "modification", marketing: "modification" });
  });

  it("dit quand un accès n'ouvre aucun module affiché (C07-187)", () => {
    const sans = (perms: readonly Permission[], ...packs: PackCode[]) => sansModuleAffiche(new Set(perms), packs);
    // Administratif reste ouvert au rôle RH : il y arrive, au lieu de son seul profil.
    expect(sans(ROLE_PERMISSIONS.rh, "haccp")).toBe(false);
    const rh = { ...T.ctx, role: "rh" as const };
    expect(landingFor(rh, { hasEmployee: false, view: viewFor(["haccp"]) })).toBe("/administratif");
    expect(landingFor(rh, { hasEmployee: false, view: viewFor(["haccp", "rh"]) })).toBe("/equipe");
    // Le salarié a « Mon espace » avec RH & Planning.
    expect(sans(ROLE_PERMISSIONS.staff, "rh")).toBe(false);
    expect(sans(ROLE_PERMISSIONS.staff, "achats")).toBe(true);
    expect(sans(ROLE_PERMISSIONS.owner, "marketing")).toBe(false);
  });
});
