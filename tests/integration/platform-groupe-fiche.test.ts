import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { PlatformAccessError } from "@/lib/services/platform/platform";
import {
  addGroupManager,
  createEstablishmentGroup,
  listEstablishmentGroups,
  setEstablishmentInGroup,
  setGroupEstablishments,
} from "@/lib/services/account/establishment-groups";
import { makeTenant, resetTestDatabase } from "./helpers";

// Audit admin lot 3, AD-18 : lier ou délier un établissement depuis la fiche du client. Données fictives.
const META = { ip: "203.0.113.30", demande: "Propriétaire, e-mail du 18/12" };
let A: Awaited<ReturnType<typeof makeTenant>>;
let X: Awaited<ReturnType<typeof makeTenant>>;
let x1: string, x2: string, groupId: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("ALTAIR");
  await db.update(schema.organizations).set({ isTest: true }).where(eq(schema.organizations.id, A.org.id));
  await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, A.userId));
  X = await makeTenant("Soleil");
  const cx = await createCompany(X.ctx, { legalName: "Soleil SAS" });
  x1 = (await createEstablishment(X.ctx, { companyId: cx.id, name: "Soleil Paris" })).id;
  x2 = (await createEstablishment(X.ctx, { companyId: cx.id, name: "Soleil Lyon" })).id;
  groupId = (await createEstablishmentGroup(A.userId, "Groupe Fiche", META)).id;
});
afterAll(async () => {
  await pool.end();
});

const members = async () =>
  (await listEstablishmentGroups(A.userId))
    .find((g) => g.id === groupId)!
    .establishments.map((e) => e.id)
    .sort();

describe("groupe depuis la fiche client (AD-18)", () => {
  it("seul le super-administrateur lie un établissement", async () => {
    await expect(setEstablishmentInGroup(X.userId, groupId, x1, true, META)).rejects.toBeInstanceOf(
      PlatformAccessError,
    );
  });

  it("ajouter un établissement garde les autres ; deux fois ne change rien", async () => {
    await setEstablishmentInGroup(A.userId, groupId, x1, true, META);
    await setEstablishmentInGroup(A.userId, groupId, x2, true, META);
    await setEstablishmentInGroup(A.userId, groupId, x2, true, META);
    expect(await members()).toEqual([x1, x2].sort());
  });

  it("délier en un geste : le gérant du groupe perd l'accès à cet établissement, journalisé", async () => {
    const r = await addGroupManager(
      A.userId,
      groupId,
      { name: "Gérant Fiche", email: "gerant.fiche@exemple.test" },
      META,
    );
    expect(r).toBeTruthy();
    await setEstablishmentInGroup(A.userId, groupId, x2, false, META);
    expect(await members()).toEqual([x1]);
    const [u] = await db.select().from(schema.users).where(eq(schema.users.email, "gerant.fiche@exemple.test"));
    const [m] = await db
      .select()
      .from(schema.memberships)
      .where(and(eq(schema.memberships.userId, u!.id), eq(schema.memberships.organizationId, X.org.id)));
    const ests = await db
      .select({ id: schema.membershipEstablishments.establishmentId })
      .from(schema.membershipEstablishments)
      .where(eq(schema.membershipEstablishments.membershipId, m!.id));
    expect(ests.map((e) => e.id)).toEqual([x1]);
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.action, "platform.group_establishments"), eq(schema.auditLog.entityId, groupId)));
    expect(audit.at(-1)!.after).toEqual({ establishments: [x1] });
  });

  it("établissement inconnu ou identifiant invalide : refusé", async () => {
    await expect(setEstablishmentInGroup(A.userId, groupId, "pas-un-id", true, META)).rejects.toThrow(/introuvable/);
    await expect(
      setEstablishmentInGroup(A.userId, groupId, "00000000-0000-4000-8000-000000000000", true, META),
    ).rejects.toThrow(/introuvable/);
  });

  it("page restée ouverte : seuls ses propres changements s'appliquent (C14-072)", async () => {
    await setGroupEstablishments(A.userId, groupId, [x1], META);
    // Ajouté depuis la fiche du client pendant que la page du groupe montrait x1 seul.
    await setEstablishmentInGroup(A.userId, groupId, x2, true, META);
    await setGroupEstablishments(A.userId, groupId, [x1], { ...META, seen: [x1] });
    expect(await members()).toEqual([x1, x2].sort());
    // Retiré ailleurs, encore coché ici : reste retiré. Décoché ici : retiré.
    await setEstablishmentInGroup(A.userId, groupId, x1, false, META);
    await setGroupEstablishments(A.userId, groupId, [x1, x2], { ...META, seen: [x1, x2] });
    expect(await members()).toEqual([x2]);
    await setGroupEstablishments(A.userId, groupId, [x1], { ...META, seen: [x2] });
    expect(await members()).toEqual([x1]);
  });

  it("gestes simultanés : rien ne se perd, les accès du gérant suivent, un seul groupe par nom", async () => {
    await setGroupEstablishments(A.userId, groupId, [], META);
    await Promise.all([x1, x2].map((e) => setEstablishmentInGroup(A.userId, groupId, e, true, META)));
    expect(await members()).toEqual([x1, x2].sort());
    const access = await db
      .select({ id: schema.membershipEstablishments.establishmentId })
      .from(schema.membershipEstablishments)
      .innerJoin(schema.memberships, eq(schema.memberships.id, schema.membershipEstablishments.membershipId))
      .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
      .where(eq(schema.users.email, "gerant.fiche@exemple.test"));
    expect(access.map((e) => e.id).sort()).toEqual([x1, x2].sort());

    const twice = await Promise.allSettled([1, 2].map(() => createEstablishmentGroup(A.userId, "Double appui", META)));
    expect(twice.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
  });
});
