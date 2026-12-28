import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { viewNeededBy } from "@/lib/auth/permission-catalog";
import { ROLE_PERMISSIONS } from "@/lib/auth/permissions";
import { MemberError, accessFingerprint } from "@/lib/services/account/members-commun";
import { getMemberAccess, setMemberPermissions } from "@/lib/services/account/members-droits";
import { inviteMember } from "@/lib/services/account/members-invitations";
import { listMembers, removeMember, updateMember } from "@/lib/services/account/members";
import { transferOwnership } from "@/lib/services/account/members-transfert";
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

const empreinte = async (id: string) => {
  const m = (await listMembers(A.ctx)).find((x) => x.id === id)!;
  return accessFingerprint({
    role: m.role,
    all: m.all,
    establishmentIds: m.establishments.map((e) => e.id),
    added: m.permissionsAdded,
    removed: m.permissionsRemoved,
  });
};
const avis = async (userId: string) =>
  (await db.select().from(schema.notifications).where(eq(schema.notifications.userId, userId))).filter(
    (n) => n.kind === "acces_change",
  );

describe("C18-066 : droits réglés page par page", () => {
  it("la personne est prévenue une fois, et pas quand rien ne change", async () => {
    const m = await invite("page-par-page@test.local");
    const userId = (await db.select().from(schema.memberships).where(eq(schema.memberships.id, m.id)))[0]!.userId;
    const avant = (await avis(userId)).length;
    const acces = await getMemberAccess(A.ctx, m.id);
    await setMemberPermissions(A.ctx, m.id, acces.roleDefaults);
    expect(await avis(userId)).toHaveLength(avant);
    const moins = acces.roleDefaults.slice(0, -1);
    await setMemberPermissions(A.ctx, m.id, moins);
    await setMemberPermissions(A.ctx, m.id, moins);
    const recus = await avis(userId);
    expect(recus).toHaveLength(avant + 1);
    expect(recus.some((n) => n.title === "Vos accès ont changé" && n.body!.includes("page par page"))).toBe(true);
  });
});

describe("C07-059 : page d'accès restée ouverte pendant qu'un autre responsable change l'accès", () => {
  it("l'ancien accès n'est pas rendu, et la page à jour enregistre normalement", async () => {
    const m = await invite("ouverte@test.local");
    const vue = await empreinte(m.id);
    await updateMember(A.ctx, m.id, { role: "viewer", allEstablishments: true });
    await expect(
      updateMember(A.ctx, m.id, { role: "director", allEstablishments: true }, undefined, vue),
    ).rejects.toThrow(/rechargez/);
    expect(await role(m.id)).toBe("viewer");
    await updateMember(A.ctx, m.id, { role: "director", allEstablishments: true }, undefined, await empreinte(m.id));
    expect(await role(m.id)).toBe("director");
  });

  it("un droit réglé un par un entre-temps compte aussi ; l'ordre des listes ne compte pas", async () => {
    const m = await invite("fin@test.local");
    const vue = await empreinte(m.id);
    await setMemberPermissions(A.ctx, m.id, ROLE_PERMISSIONS.director.slice(1));
    await expect(
      updateMember(A.ctx, m.id, { role: "viewer", allEstablishments: true }, undefined, vue),
    ).rejects.toThrow(/rechargez/);
    const a = { role: "viewer", all: false, added: null, removed: [] };
    expect(accessFingerprint({ ...a, establishmentIds: ["1", "2"] })).toBe(
      accessFingerprint({ ...a, establishmentIds: ["2", "1"] }),
    );
  });
});

describe("C07-070 : le réglage fin d'une page restée ouverte ne rend pas un droit retiré", () => {
  it("même rôle, droits baissés entre-temps : refusé, puis accepté sur la page rechargée", async () => {
    const m = await invite("fin-ouvert@test.local");
    const role0 = (await listMembers(A.ctx)).find((x) => x.id === m.id)!.role;
    const vue = await empreinte(m.id);
    const tout = ROLE_PERMISSIONS[role0];
    // Un droit dont aucun autre ne dépend : retirer un « Voir » retire aussi ses gestes (C11-075).
    const retire = tout.find((p) => !tout.some((q) => viewNeededBy(q) === p))!;
    await setMemberPermissions(
      A.ctx,
      m.id,
      tout.filter((p) => p !== retire),
    );
    const save = (shown: string) => setMemberPermissions(A.ctx, m.id, tout, undefined, undefined, role0, shown);
    await expect(save(vue)).rejects.toThrow(/rechargez/);
    const [apres] = await db.select().from(schema.memberships).where(eq(schema.memberships.id, m.id));
    expect(apres!.permissionsRemoved).toEqual([retire]);
    expect(await save(await empreinte(m.id))).toEqual({ added: [], removed: [] });
  });
});

describe("C07-060 : la personne sait que son accès a changé", () => {
  it("un avis au changement de rôle, aucun quand rien ne change, aucun à la première invitation", async () => {
    const m = await invite("avisee@test.local");
    expect(await avis(m.userId)).toHaveLength(0);
    await updateMember(A.ctx, m.id, { role: "viewer", allEstablishments: true });
    await updateMember(A.ctx, m.id, { role: "viewer", allEstablishments: true });
    const [un, ...reste] = await avis(m.userId);
    expect(reste).toHaveLength(0);
    expect(un!.title).toBe("Vos accès ont changé");
    expect(un!.body).toContain("pour tous les restaurants");
  });

  it("une personne retirée puis reprise, dont le compte sert encore, est prévenue", async () => {
    const m = await invite("reprise@test.local");
    await removeMember(A.ctx, m.id);
    await inviteMember(A.ctx, {
      name: "Personne",
      email: "reprise@test.local",
      role: "viewer",
      allEstablishments: true,
    });
    const recus = await avis(m.userId);
    expect(recus.map((n) => n.title)).toEqual(["Un accès vous est ouvert"]);
    expect(recus[0]!.body).toContain("mot de passe habituel");
  });
});
