import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { inviteMember, transferOwnership } from "@/lib/services/account/members";
import { MemberError } from "@/lib/services/account/members";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const membership = async (email: string, org: string) =>
  (
    await db
      .select({ m: schema.memberships })
      .from(schema.memberships)
      .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
      .where(and(eq(schema.users.email, email), eq(schema.memberships.organizationId, org)))
  )[0]!.m;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Direction");
  B = await makeTenant("Ailleurs");
  const co = await createCompany(A.ctx, { legalName: "Direction SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
  await inviteMember(A.ctx, {
    name: "Nouvelle Directrice",
    email: "dir@test.local",
    role: "manager",
    allEstablishments: false,
    establishmentIds: [est],
  });
  await inviteMember(A.ctx, {
    name: "Jamais Venu",
    email: "jamais@test.local",
    role: "manager",
    allEstablishments: true,
  });
  await db.update(schema.users).set({ lastLoginAt: new Date() }).where(eq(schema.users.email, "dir@test.local"));
});
afterAll(async () => {
  await pool.end();
});

describe("Transférer la direction (UX-002)", () => {
  it("refuse : non-propriétaire, membre jamais connecté, autre organisation", async () => {
    const dir = await membership("dir@test.local", A.org.id);
    await expect(transferOwnership({ ...A.ctx, role: "admin" }, dir.id)).rejects.toBeInstanceOf(MemberError);
    await expect(transferOwnership(A.ctx, (await membership("jamais@test.local", A.org.id)).id)).rejects.toThrow(
      /connectée/,
    );
    await expect(transferOwnership(B.ctx, dir.id)).rejects.toThrow(/introuvable/);
  });

  it("le membre devient propriétaire de tout, l'ancien propriétaire administrateur ; sessions fermées ; journal", async () => {
    const dir = await membership("dir@test.local", A.org.id);
    await db.insert(schema.sessions).values({
      id: "s-transfert-test",
      userId: A.userId,
      organizationId: A.org.id,
      expiresAt: new Date(Date.now() + 3_600_000),
    });
    await transferOwnership(A.ctx, dir.id);
    const after = await membership("dir@test.local", A.org.id);
    expect(after.role).toBe("owner");
    expect(after.allEstablishments).toBe(true);
    expect(
      (
        await db
          .select()
          .from(schema.membershipEstablishments)
          .where(eq(schema.membershipEstablishments.membershipId, dir.id))
      ).length,
    ).toBe(0);
    const [me] = await db
      .select()
      .from(schema.memberships)
      .where(and(eq(schema.memberships.userId, A.userId), eq(schema.memberships.organizationId, A.org.id)));
    expect(me!.role).toBe("admin");
    expect((await db.select().from(schema.sessions).where(eq(schema.sessions.userId, A.userId))).length).toBe(0);
    const [log] = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "member.transfer_ownership")),
      );
    expect(log).toBeTruthy();
    // Les deux personnes sont prévenues (C07-055).
    const told = await db
      .select({ u: schema.notifications.userId })
      .from(schema.notifications)
      .where(eq(schema.notifications.kind, "direction_transferee"));
    expect(told.map((n) => n.u).sort()).toEqual([after.userId, A.userId].sort());
    // L'ancien propriétaire ne peut plus transférer.
    await expect(transferOwnership({ ...A.ctx, role: "admin" }, dir.id)).rejects.toBeInstanceOf(MemberError);
  });
});
