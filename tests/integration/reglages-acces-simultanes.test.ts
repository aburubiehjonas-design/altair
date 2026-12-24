import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { ROLE_PERMISSIONS } from "@/lib/auth/permissions";
import {
  MemberError,
  inviteMember,
  removeMember,
  setMemberPermissions,
  transferOwnership,
  updateMember,
} from "@/lib/services/account/members";
import { makeTenant, resetTestDatabase } from "./helpers";

// Audit 360° du 24/12/2026, chantier 07 (Réglages), C07-023 et 024 : deux gestes au même instant sur le même accès.
let A: Awaited<ReturnType<typeof makeTenant>>;
const invite = async (email: string, role: "director" | "viewer" = "director") => {
  await inviteMember(A.ctx, { name: "Personne", email, role, allEstablishments: true });
  const [u] = await db.select().from(schema.users).where(eq(schema.users.email, email));
  await db.update(schema.users).set({ lastLoginAt: new Date() }).where(eq(schema.users.id, u!.id));
  const [m] = await db
    .select()
    .from(schema.memberships)
    .where(and(eq(schema.memberships.userId, u!.id), eq(schema.memberships.organizationId, A.org.id)));
  return m!;
};
const role = async (id: string) =>
  (await db.select().from(schema.memberships).where(eq(schema.memberships.id, id)))[0]?.role;
/** Tient l'accès verrouillé, lance le second geste, puis le laisse passer après le premier. */
const pendant = async (
  id: string,
  premier: Partial<typeof schema.memberships.$inferInsert>,
  second: () => Promise<unknown>,
) => {
  let suite!: Promise<unknown>;
  await db.transaction(async (tx) => {
    await tx.update(schema.memberships).set(premier).where(eq(schema.memberships.id, id));
    suite = second().then(
      () => "passé",
      (e: unknown) => e,
    );
    await new Promise((r) => setTimeout(r, 300));
  });
  return suite;
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("AccesSimultanes");
});
afterAll(() => pool.end());

describe("C07-023 : la direction ne se perd pas dans un geste simultané", () => {
  it("la personne devient propriétaire pendant qu'on change son rôle ou qu'on la supprime : refusé", async () => {
    const m = await invite("un@test.local");
    const change = await pendant(m.id, { role: "owner" }, () =>
      updateMember(A.ctx, m.id, { role: "viewer", allEstablishments: true }),
    );
    expect(change).toBeInstanceOf(MemberError);
    await db.update(schema.memberships).set({ role: "director" }).where(eq(schema.memberships.id, m.id));
    const retrait = await pendant(m.id, { role: "owner" }, () => removeMember(A.ctx, m.id));
    expect(retrait).toBeInstanceOf(MemberError);
    expect(await role(m.id)).toBe("owner");
    await db.update(schema.memberships).set({ role: "director" }).where(eq(schema.memberships.id, m.id));
  });

  it("une page restée ouverte ne rend pas les droits d'un rôle retiré", async () => {
    const m = await invite("deux@test.local");
    await updateMember(A.ctx, m.id, { role: "viewer", allEstablishments: true });
    await expect(
      setMemberPermissions(A.ctx, m.id, [...ROLE_PERMISSIONS.director], undefined, undefined, "director"),
    ).rejects.toThrow(/rechargez/);
    const [apres] = await db.select().from(schema.memberships).where(eq(schema.memberships.id, m.id));
    expect(apres!.permissionsAdded).toEqual([]);
  });

  it("transfert de direction et retrait lancés ensemble : il reste toujours un propriétaire", async () => {
    const m = await invite("trois@test.local");
    await Promise.allSettled([transferOwnership(A.ctx, m.id), removeMember(A.ctx, m.id)]);
    const owners = await db
      .select()
      .from(schema.memberships)
      .where(and(eq(schema.memberships.organizationId, A.org.id), eq(schema.memberships.role, "owner")));
    expect(owners).toHaveLength(1);
  });
});

describe("C07-024 : même invitation envoyée par deux responsables", () => {
  it("un seul accès créé, l'autre reçoit une explication", async () => {
    const [o] = await db
      .select()
      .from(schema.memberships)
      .where(and(eq(schema.memberships.organizationId, A.org.id), eq(schema.memberships.role, "owner")));
    const ctx = { ...A.ctx, userId: o!.userId };
    const r = await Promise.allSettled(
      [1, 2, 3].map(() =>
        inviteMember(ctx, { name: "Double", email: "double@test.local", role: "viewer", allEstablishments: true }),
      ),
    );
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    for (const x of r) if (x.status === "rejected") expect(x.reason).toBeInstanceOf(MemberError);
  });
});
