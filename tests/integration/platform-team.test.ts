import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createSession, getSession } from "@/lib/services/core/auth";
import { PlatformAccessError, listPlatformOrganizations, platformAccess } from "@/lib/services/platform/platform";
import { getPlatformClient, startAssistance } from "@/lib/services/platform/platform-admin";
import { inviteTeamMember, listTeam, setTeamPoles } from "@/lib/services/platform/platform-team";
import { makeTenant, resetTestDatabase } from "./helpers";

const META = { ip: "203.0.113.10", userAgent: "vitest" };
let A: Awaited<ReturnType<typeof makeTenant>>;
let H: Awaited<ReturnType<typeof makeTenant>>; // client HACCP seul
let P: Awaited<ReturnType<typeof makeTenant>>; // client Achats seul

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("ALTAIR");
  await db.update(schema.organizations).set({ isTest: true }).where(eq(schema.organizations.id, A.org.id));
  await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, A.userId));
  H = await makeTenant("Brasserie");
  await db
    .update(schema.organizations)
    .set({ modulePacks: ["haccp"] })
    .where(eq(schema.organizations.id, H.org.id));
  P = await makeTenant("Bistrot");
  await db
    .update(schema.organizations)
    .set({ modulePacks: ["achats"] })
    .where(eq(schema.organizations.id, P.org.id));
});
afterAll(async () => {
  await pool.end();
});

describe("équipe Admin ALTAIR par pôle", () => {
  let haccpId: string;

  it("inviter une adresse inconnue : compte dans la société ALTAIR (lecture seule), lien envoyé, pôles posés", async () => {
    const r = await inviteTeamMember(
      A.userId,
      { name: "Camille HACCP", email: "Camille.Haccp@exemple.fr", poles: ["haccp"] },
      META,
    );
    expect(r.created).toBe(true);
    expect(r.invite?.token).toBeTruthy();
    const [u] = await db.select().from(schema.users).where(eq(schema.users.email, "camille.haccp@exemple.fr"));
    haccpId = u!.id;
    expect(u).toMatchObject({
      platformHaccp: true,
      platformRh: false,
      platformPurchasing: false,
      platformAdmin: false,
    });
    const [m] = await db
      .select({ role: schema.memberships.role })
      .from(schema.memberships)
      .where(and(eq(schema.memberships.userId, haccpId), eq(schema.memberships.organizationId, A.org.id)));
    expect(m?.role).toBe("viewer");
    expect(await platformAccess(haccpId)).toEqual({ admin: false, poles: ["haccp"], clients: null });
    expect((await listTeam(A.userId)).map((t) => [t.displayName, t.poles])).toEqual([
      ["ALTAIR", ["haccp", "rh", "achats", "marketing"]],
      ["Camille HACCP", ["haccp"]],
    ]);
  });

  it("un pôle ne voit que les clients de son module et ne gère pas l'équipe", async () => {
    expect((await listPlatformOrganizations(haccpId)).map((o) => o.name)).toEqual(["Brasserie"]);
    await expect(getPlatformClient(haccpId, P.org.id)).rejects.toThrow(/introuvable/);
    await expect(getPlatformClient(haccpId, A.org.id)).rejects.toThrow(/introuvable/);
    expect((await getPlatformClient(haccpId, H.org.id)).name).toBe("Brasserie");
    await expect(listTeam(haccpId)).rejects.toBeInstanceOf(PlatformAccessError);
    await expect(setTeamPoles(haccpId, haccpId, ["haccp", "rh", "achats"])).rejects.toBeInstanceOf(PlatformAccessError);
  });

  it("assistance seulement chez un client de son module", async () => {
    await expect(startAssistance(haccpId, P.org.id, META)).rejects.toThrow(/introuvable/);
    const s = await startAssistance(haccpId, H.org.id, META);
    expect((await getSession(s.token))?.session.impersonatorUserId).toBe(haccpId);
  });

  it("changer de pôles ferme ses sessions ; aucun pôle = plus d'accès ni d'assistance", async () => {
    const own = await createSession(haccpId, META);
    await setTeamPoles(A.userId, haccpId, ["achats"], META);
    expect(await getSession(own.token)).toBeNull();
    expect((await listPlatformOrganizations(haccpId)).map((o) => o.name)).toEqual(["Bistrot"]);
    const s = await startAssistance(haccpId, P.org.id, META);
    await setTeamPoles(A.userId, haccpId, [], META);
    expect(await platformAccess(haccpId)).toBeNull();
    await expect(listPlatformOrganizations(haccpId)).rejects.toBeInstanceOf(PlatformAccessError);
    expect(await getSession(s.token)).not.toBeNull(); // la session existe, mais currentSession la refuse (assistanceAdmin)
    const log = await db
      .select({ action: schema.auditLog.action })
      .from(schema.auditLog)
      .where(eq(schema.auditLog.action, "platform.team_poles"));
    expect(log).toHaveLength(3);
  });

  it("une adresse déjà connue garde son compte et reçoit ses pôles ; le super-administrateur ne se modifie pas", async () => {
    const [u] = await db.select({ email: schema.users.email }).from(schema.users).where(eq(schema.users.id, H.userId));
    expect(await inviteTeamMember(A.userId, { name: "Xavier", email: u!.email, poles: ["rh"] }, META)).toEqual({
      created: false,
      invite: null,
    });
    expect(await platformAccess(H.userId)).toEqual({ admin: false, poles: ["rh"], clients: null });
    await expect(setTeamPoles(A.userId, A.userId, [], META)).rejects.toThrow(/tous les pôles/);
    await expect(inviteTeamMember(A.userId, { name: "Sans pôle", email: "z@exemple.fr", poles: [] })).rejects.toThrow();
  });
});
