import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { inviteMember } from "@/lib/services/account/members-invitations";
import { transferOwnership, transferOwnershipByAltair } from "@/lib/services/account/members-transfert";
import { MemberError } from "@/lib/services/account/members-commun";
import {
  addGroupManager,
  createEstablishmentGroup,
  deleteEstablishmentGroup,
  setGroupEstablishments,
} from "@/lib/services/account/establishment-groups";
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

describe("Propriétaire changé par ALTAIR (C14-264)", () => {
  const META = { ip: "203.0.113.9" };
  const ask = (admin: string, organizationId: string, userId: string, reason = "le repreneur, Kbis reçu") =>
    transferOwnershipByAltair(admin, { organizationId, userId, reason }, META);

  it("un membre déjà connecté devient propriétaire, l'ancien administrateur ; prévenus, journal, sessions fermées", async () => {
    const P = await makeTenant("Plateforme");
    await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, P.userId));
    const C = await makeTenant("Restaurant vendu");
    for (const [name, email] of [
      ["Repreneur Fictif", "repreneur@test.local"],
      ["Jamais Connecté", "absent@test.local"],
    ] as const)
      await inviteMember(C.ctx, { name, email, role: "manager", allEstablishments: true });
    const next = (await membership("repreneur@test.local", C.org.id)).userId;
    const never = (await membership("absent@test.local", C.org.id)).userId;
    await expect(ask(C.userId, C.org.id, next)).rejects.toThrow();
    await expect(ask(P.userId, C.org.id, next)).rejects.toThrow(/connectée/);
    await db.update(schema.users).set({ lastLoginAt: new Date() }).where(eq(schema.users.id, next));
    await expect(ask(P.userId, C.org.id, never)).rejects.toThrow(/connectée/);
    await expect(ask(P.userId, C.org.id, next, " ")).rejects.toThrow(/qui l'a demandé/);
    await expect(ask(P.userId, C.org.id, C.userId)).rejects.toThrow(/déjà propriétaire/);
    await expect(ask(P.userId, B.org.id, next)).rejects.toThrow(/introuvable/);
    await expect(ask(P.userId, P.org.id, P.userId)).rejects.toThrow(/administrateur ALTAIR/);
    await db.insert(schema.sessions).values({
      id: "s-vendu",
      userId: C.userId,
      organizationId: C.org.id,
      expiresAt: new Date(Date.now() + 3_600_000),
    });

    expect(await ask(P.userId, C.org.id, next)).toEqual({ name: "Repreneur Fictif" });
    const roles = await db
      .select({ u: schema.memberships.userId, r: schema.memberships.role })
      .from(schema.memberships)
      .where(eq(schema.memberships.organizationId, C.org.id));
    expect(new Map(roles.map((x) => [x.u, x.r]))).toEqual(
      new Map([
        [next, "owner"],
        [C.userId, "admin"],
        [never, "manager"],
      ]),
    );
    expect(await db.select().from(schema.sessions).where(eq(schema.sessions.id, "s-vendu"))).toHaveLength(0);
    const [line] = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "platform.client_owner"));
    expect(line).toMatchObject({ organizationId: C.org.id, userId: P.userId, reason: "le repreneur, Kbis reçu" });
    const told = await db
      .select({ u: schema.notifications.userId })
      .from(schema.notifications)
      .where(
        and(
          eq(schema.notifications.organizationId, C.org.id),
          eq(schema.notifications.title, "Direction transférée à Repreneur Fictif"),
        ),
      );
    expect(new Set(told.map((x) => x.u))).toEqual(new Set([next, C.userId]));
  });

  it("gérant d'un groupe devenu propriétaire : il le reste quand le groupe est supprimé (C14-269)", async () => {
    const P = await makeTenant("Plateforme groupe");
    await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, P.userId));
    const C = await makeTenant("Restaurant du groupe");
    const co = await createCompany(C.ctx, { legalName: "Groupe SAS" });
    const place = (await createEstablishment(C.ctx, { companyId: co.id, name: "La Table" })).id;
    const meta = { ip: null, demande: "le propriétaire, par téléphone" };
    const g = (await createEstablishmentGroup(P.userId, "Groupe Fictif", meta)).id;
    await setGroupEstablishments(P.userId, g, [place], meta);
    await addGroupManager(P.userId, g, { name: "Gérante Groupe", email: "gerante@test.local" }, meta);
    const before = await membership("gerante@test.local", C.org.id);
    expect(before.viaGroup).toBe(true);
    await db.update(schema.users).set({ lastLoginAt: new Date() }).where(eq(schema.users.id, before.userId));
    await ask(P.userId, C.org.id, before.userId);
    await deleteEstablishmentGroup(P.userId, g, meta);
    expect(await membership("gerante@test.local", C.org.id)).toMatchObject({
      role: "owner",
      viaGroup: false,
      allEstablishments: true,
    });
  });

  it("transferts au même instant, par ALTAIR et par le propriétaire : jamais bloqués, un seul propriétaire (C14-272)", async () => {
    const P = await makeTenant("Plateforme course");
    await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, P.userId));
    for (let k = 0; k < 6; k++) {
      const C = await makeTenant(`Course ${k}`);
      for (const n of ["un", "deux"])
        await inviteMember(C.ctx, { name: n, email: `${n}${k}@course.test`, role: "manager", allEstablishments: true });
      const [a, b] = [
        await membership(`un${k}@course.test`, C.org.id),
        await membership(`deux${k}@course.test`, C.org.id),
      ];
      for (const x of [a, b])
        await db.update(schema.users).set({ lastLoginAt: new Date() }).where(eq(schema.users.id, x.userId));
      const done = await Promise.allSettled([
        ask(P.userId, C.org.id, a.userId),
        ask(P.userId, C.org.id, b.userId),
        transferOwnership(C.ctx, a.id),
      ]);
      for (const d of done) if (d.status === "rejected") expect(d.reason).toBeInstanceOf(MemberError);
      const owners = await db
        .select({ id: schema.memberships.id })
        .from(schema.memberships)
        .where(and(eq(schema.memberships.organizationId, C.org.id), eq(schema.memberships.role, "owner")));
      expect(owners).toHaveLength(1);
    }
  });
});
