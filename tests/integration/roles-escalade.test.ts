/**
 * Audit rôles et réglages du 21/12/2026 (RO-01, RO-05, RO-07, RO-08) : pas d'escalade de droits par la gestion des membres,
 * accès d'un gérant de groupe réglé par ALTAIR seulement, propriétaire en tête de liste.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createUser } from "@/lib/services/core/auth";
import { loadAccessContext } from "@/lib/services/core/access";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { grantableRolesFor, listMembers, removeMember, updateMember } from "@/lib/services/account/members";
import { inviteMember } from "@/lib/services/account/members-invitations";
import type { AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
let delegate: AccessContext;

async function member(email: string, role: string, added: string[] = [], viaGroup = false) {
  const userId = await createUser({ email, displayName: email.split("@")[0]!, password: "MotDePasseTest-123" });
  const [m] = await db
    .insert(schema.memberships)
    .values({
      userId,
      organizationId: A.org.id,
      role: role as "manager",
      allEstablishments: true,
      permissionsAdded: added,
      viaGroup,
    })
    .returning();
  return { userId, membershipId: m!.id };
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Rangs");
  const co = await createCompany(A.ctx, { legalName: "Rangs SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Rang" })).id;
  // Un responsable à qui le propriétaire a ajouté « Gérer les membres » à la main.
  const d = await member("delegue@test.local", "manager", ["members.manage"]);
  delegate = (await loadAccessContext(d.userId, A.org.id))!;
});
afterAll(async () => {
  await pool.end();
});

describe("pas d'escalade par la gestion des membres (RO-01)", () => {
  it("un délégué ne crée pas un rôle plus fort que le sien, même pour un second compte", async () => {
    await expect(
      inviteMember(delegate, { name: "Moi bis", email: "bis@test.local", role: "director", allEstablishments: true }),
    ).rejects.toThrow(/droits que vous n'avez pas/);
    await expect(
      inviteMember(delegate, {
        name: "Compta",
        email: "compta@test.local",
        role: "accountant",
        allEstablishments: true,
      }),
    ).rejects.toThrow(/droits que vous n'avez pas/);
    // Rôle par module au-delà de ses droits : RH en modification donne les données sensibles, qu'il n'a pas.
    await expect(
      inviteMember(delegate, {
        name: "RH",
        email: "rh@test.local",
        role: "module",
        moduleRoles: { rh: "modification" },
        allEstablishments: true,
      }),
    ).rejects.toThrow(/droits que vous n'avez pas/);
    // Dans ses droits : un chef, ou un rôle par module HACCP, passent.
    const ok = await inviteMember(delegate, {
      name: "Chef",
      email: "chef@test.local",
      role: "chef",
      allEstablishments: false,
      establishmentIds: [est],
    });
    expect(ok.token).toBeTruthy();
    const roles = grantableRolesFor(delegate);
    expect(roles).toContain("chef");
    expect(roles).not.toContain("director");
    expect(roles).not.toContain("admin");
    expect(grantableRolesFor(A.ctx)).toContain("admin");
  });

  it("un délégué ne modifie ni ne supprime un membre plus fort que lui, ni ne le promeut", async () => {
    const dir = await member("dir@test.local", "director");
    await expect(updateMember(delegate, dir.membershipId, { role: "chef", allEstablishments: true })).rejects.toThrow(
      /droits que vous n'avez pas/,
    );
    await expect(removeMember(delegate, dir.membershipId)).rejects.toThrow(/droits que vous n'avez pas/);
    const staff = await member("staff@test.local", "staff");
    await expect(
      updateMember(delegate, staff.membershipId, { role: "director", allEstablishments: true }),
    ).rejects.toThrow(/droits que vous n'avez pas/);
    await updateMember(delegate, staff.membershipId, { role: "chef", allEstablishments: true });
    const list = await listMembers(delegate);
    expect(list.find((m) => m.email === "dir@test.local")!.editable).toBe(false);
    expect(list.find((m) => m.email === "staff@test.local")!.editable).toBe(true);
  });

  it("le propriétaire garde la main sur tout", async () => {
    const m = await member("promu@test.local", "staff");
    await updateMember(A.ctx, m.membershipId, { role: "director", allEstablishments: true });
    const [row] = await db.select().from(schema.memberships).where(eq(schema.memberships.id, m.membershipId));
    expect(row!.role).toBe("director");
  });
});

describe("gérant de groupe et ordre de la liste (RO-07, RO-08)", () => {
  it("l'accès ouvert par un groupe d'établissements ne se modifie pas depuis le compte client", async () => {
    const g = await member("groupe@test.local", "admin", [], true);
    const list = await listMembers(A.ctx);
    expect(list[0]!.role).toBe("owner");
    const row = list.find((m) => m.email === "groupe@test.local")!;
    expect(row).toMatchObject({ viaGroup: true, editable: false, customizable: false });
    await expect(removeMember(A.ctx, g.membershipId)).rejects.toThrow(/groupe d'établissements/);
    await expect(updateMember(A.ctx, g.membershipId, { role: "viewer", allEstablishments: true })).rejects.toThrow(
      /groupe d'établissements/,
    );
  });
});
