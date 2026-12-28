import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { hashPassword } from "@/lib/services/core/auth";
import { deleteMyAccount } from "@/lib/services/account/my-account";
import { inviteMember } from "@/lib/services/account/members-invitations";
import { removeMember, updateMember } from "@/lib/services/account/members";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import {
  createTablet,
  devicesAddedBy,
  listTablets,
  loadTabletSession,
  pairTablet,
  stoppedDevicesOf,
} from "@/lib/services/account/tablets";
import { makeTenant, resetTestDatabase } from "./helpers";

// Audit 360° du 24/12/2026, chantier 07 (Réglages), C07-026 : les tablettes ajoutées par un membre qui perd son accès.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const membre = async (email: string) => {
  await inviteMember(A.ctx, { name: "Chef", email, role: "director", allEstablishments: true });
  const [u] = await db.select().from(schema.users).where(eq(schema.users.email, email));
  const [m] = await db
    .select()
    .from(schema.memberships)
    .where(and(eq(schema.memberships.userId, u!.id), eq(schema.memberships.organizationId, A.org.id)));
  const ctx: AccessContext = { ...A.ctx, userId: u!.id, role: "director", establishmentIds: null };
  return { id: m!.id, userId: u!.id, ctx };
};
const appareil = async (ctx: AccessContext, name: string) => {
  const { code } = await createTablet(ctx, { establishmentId: est, mode: "haccp", name });
  return (await pairTablet(code)).token;
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("AppareilsMembre");
  const c = await createCompany(A.ctx, { legalName: "Test SAS" });
  est = (await createEstablishment(A.ctx, { companyId: c.id, name: "Cuisine test" })).id;
});
afterAll(() => pool.end());

describe("C07-026 : retirer un membre n'arrête plus une tablette sans prévenir", () => {
  it("sans choix : l'appareil s'arrête, la fiche l'annonce avant et la liste le montre après", async () => {
    const m = await membre("part@test.local");
    const token = await appareil(m.ctx, "Cuisine");
    expect(await loadTabletSession(token, null)).not.toBeNull();
    expect(await devicesAddedBy(A.ctx, m.userId)).toEqual([{ name: "Cuisine", mayKeep: true }]);
    await removeMember(A.ctx, m.id);
    expect(await loadTabletSession(token, null)).toBeNull();
    expect((await listTablets(A.ctx)).find((t) => t.name === "Cuisine")!.stopped).toBe(true);
  });

  it("il supprime lui-même son compte : le propriétaire reçoit le nom des appareils arrêtés (C07-036)", async () => {
    const m = await membre("seul@test.local");
    await appareil(m.ctx, "Bar fictif");
    await db
      .update(schema.users)
      .set({ passwordHash: await hashPassword("MotDePasseTest-123") })
      .where(eq(schema.users.id, m.userId));
    await deleteMyAccount(m.userId, { password: "MotDePasseTest-123", confirm: "SUPPRIMER" }, { ip: null });
    const [n] = await db
      .select()
      .from(schema.notifications)
      .where(and(eq(schema.notifications.userId, A.userId), eq(schema.notifications.kind, "compte_supprime")));
    expect(n!.body).toContain("s'est arrêté : Bar fictif.");
  });

  it("« garder en service » : l'appareil continue sans nouveau code, au nom de la personne qui retire l'accès", async () => {
    const m = await membre("garde@test.local");
    const token = await appareil(m.ctx, "Plonge");
    await removeMember(A.ctx, m.id, undefined, { keepDevices: true });
    expect(await loadTabletSession(token, null)).not.toBeNull();
    const t = (await listTablets(A.ctx)).find((x) => x.name === "Plonge")!;
    expect(t.stopped).toBe(false);
    const audit = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, t.id));
    expect(audit.map((a) => a.action)).toContain("tablet.take_over");
  });

  it("un rôle réduit : les appareils arrêtés sont nommés ; un rôle qui suffit ne signale rien", async () => {
    const m = await membre("reduit@test.local");
    await appareil(m.ctx, "Bar");
    expect(await stoppedDevicesOf(A.ctx, m.id)).toEqual([]);
    await updateMember(A.ctx, m.id, { role: "viewer", allEstablishments: true });
    expect(await stoppedDevicesOf(A.ctx, m.id)).toEqual(["Bar"]);
  });
});

describe("C13-078 : un appareil relié s'annonce", () => {
  const avis = (userId: string, name: string) =>
    db
      .select()
      .from(schema.notifications)
      .where(
        and(
          eq(schema.notifications.userId, userId),
          eq(schema.notifications.kind, "appareil_relie"),
          eq(schema.notifications.title, `Nouvel appareil relié : ${name}`),
        ),
      );

  it("le propriétaire et la personne qui a créé le code l'apprennent, pas les autres membres", async () => {
    const m = await membre("relie@test.local");
    const autre = await membre("autre@test.local");
    await appareil(m.ctx, "Téléphone inconnu");
    for (const id of [A.userId, m.userId]) {
      const list = await avis(id, "Téléphone inconnu");
      expect(list).toHaveLength(1);
      expect(list[0]!.body).toContain("Tablette HACCP, Cuisine test");
      expect(list[0]!.href).toBe("/haccp/appareils");
    }
    expect(await avis(autre.userId, "Téléphone inconnu")).toHaveLength(0);
  });

  it("le propriétaire qui relie lui-même reçoit un seul avis ; un code refusé n'en envoie aucun", async () => {
    const { code } = await createTablet(A.ctx, { establishmentId: est, mode: "achats", name: "Réserve" });
    await expect(pairTablet(code, new Date(), undefined, null, "haccp")).rejects.toThrow("Achats");
    expect(await avis(A.userId, "Réserve")).toHaveLength(0);
    await pairTablet(code);
    await expect(pairTablet(code)).rejects.toThrow("Code inconnu ou expiré");
    expect(await avis(A.userId, "Réserve")).toHaveLength(1);
  });
});
