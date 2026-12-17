import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PlatformAccessError, PlatformActionError, platformAccess } from "@/lib/services/platform/platform";
import { listSwitchTargets, startAssistance } from "@/lib/services/platform/platform-admin";
import { inviteTeamMember, listTeam, setTeamClients } from "@/lib/services/platform/platform-team";
import { makeTenant, resetTestDatabase } from "./helpers";

const META = { ip: "203.0.113.11", userAgent: "vitest" };
let A: Awaited<ReturnType<typeof makeTenant>>; // société ALTAIR (super-administrateur)
let H: Awaited<ReturnType<typeof makeTenant>>; // client HACCP + RH
let R: Awaited<ReturnType<typeof makeTenant>>; // client RH seul
let M: Awaited<ReturnType<typeof makeTenant>>; // client Marketing seul
let rhId: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("ALTAIR");
  await db.update(schema.organizations).set({ isTest: true }).where(eq(schema.organizations.id, A.org.id));
  await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, A.userId));
  H = await makeTenant("Brasserie");
  await db
    .update(schema.organizations)
    .set({ modulePacks: ["haccp", "rh"] })
    .where(eq(schema.organizations.id, H.org.id));
  R = await makeTenant("Bistrot");
  await db
    .update(schema.organizations)
    .set({ modulePacks: ["rh"] })
    .where(eq(schema.organizations.id, R.org.id));
  M = await makeTenant("Café");
  await db
    .update(schema.organizations)
    .set({ modulePacks: ["marketing"] })
    .where(eq(schema.organizations.id, M.org.id));
  await inviteTeamMember(A.userId, { name: "Sam RH", email: "sam.rh@exemple.fr", poles: ["rh"] }, META);
  const [u] = await db
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(eq(schema.users.email, "sam.rh@exemple.fr"));
  rhId = u!.id;
});
afterAll(async () => {
  await pool.end();
});

describe("sélecteur de restaurant de l'équipe ALTAIR", () => {
  it("super-administrateur : tous les clients avec leurs établissements, sans sa propre société", async () => {
    const t = await listSwitchTargets(A.userId);
    expect(t.map((x) => x.name)).toEqual(["Bistrot", "Brasserie", "Café"]);
    expect(t.every((x) => x.available)).toBe(true);
    expect(t.find((x) => x.id === H.org.id)?.establishments).toEqual(expect.any(Array));
  });

  it("client suspendu : listé mais indisponible", async () => {
    await db.update(schema.organizations).set({ suspendedAt: new Date() }).where(eq(schema.organizations.id, M.org.id));
    expect((await listSwitchTargets(A.userId)).find((x) => x.id === M.org.id)?.available).toBe(false);
    await db.update(schema.organizations).set({ suspendedAt: null }).where(eq(schema.organizations.id, M.org.id));
  });

  it("refusé à un compte client", async () => {
    await expect(listSwitchTargets(R.userId)).rejects.toBeInstanceOf(PlatformAccessError);
  });

  it("pôle RH : les clients RH, jamais la société ALTAIR ni un client hors de son module", async () => {
    expect((await listSwitchTargets(rhId)).map((x) => x.name)).toEqual(["Bistrot", "Brasserie"]);
  });
});

describe("restaurants confiés à un membre de l'équipe", () => {
  it("une sélection limite la liste, l'assistance et l'accès ; « Tous » la rétablit ; journalisé", async () => {
    expect(await setTeamClients(A.userId, rhId, [R.org.id], META)).toEqual([R.org.id]);
    expect(await platformAccess(rhId)).toEqual({ admin: false, poles: ["rh"], clients: [R.org.id] });
    expect((await listSwitchTargets(rhId)).map((x) => x.name)).toEqual(["Bistrot"]);
    await expect(startAssistance(rhId, H.org.id, META)).rejects.toBeInstanceOf(PlatformActionError);
    const s = await startAssistance(rhId, R.org.id, META);
    expect(s.organizationId).toBe(R.org.id);
    expect((await listTeam(A.userId)).find((m) => m.userId === rhId)?.clients).toEqual([R.org.id]);
    // Retrait d'un client : l'assistance en cours est fermée.
    await setTeamClients(A.userId, rhId, null, META);
    const [gone] = await db.select().from(schema.sessions).where(eq(schema.sessions.impersonatorUserId, rhId));
    expect(gone).toBeUndefined();
    expect((await listSwitchTargets(rhId)).map((x) => x.name)).toEqual(["Bistrot", "Brasserie"]);
    const log = await db
      .select({ after: schema.auditLog.after })
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.action, "platform.team_clients"), eq(schema.auditLog.entityId, rhId)));
    expect(log.map((l) => l.after)).toEqual([{ clients: [R.org.id] }, { clients: "tous" }]);
  });

  it("refusé hors super-administrateur, sélection vide ou sur le super-administrateur", async () => {
    await expect(setTeamClients(rhId, rhId, null, META)).rejects.toBeInstanceOf(PlatformAccessError);
    await expect(setTeamClients(A.userId, rhId, ["pas-un-uuid"], META)).rejects.toThrow(/au moins un restaurant/);
    await expect(setTeamClients(A.userId, A.userId, null, META)).rejects.toThrow(/super-administrateur/);
  });

  it("pôle Marketing : invité comme les autres, voit les clients Marketing", async () => {
    await inviteTeamMember(A.userId, { name: "Lou Marketing", email: "lou.mk@exemple.fr", poles: ["marketing"] }, META);
    const [u] = await db
      .select({ id: schema.users.id, mk: schema.users.platformMarketing })
      .from(schema.users)
      .where(eq(schema.users.email, "lou.mk@exemple.fr"));
    expect(u?.mk).toBe(true);
    expect((await listSwitchTargets(u!.id)).map((x) => x.name)).toEqual(["Café"]);
  });
});
