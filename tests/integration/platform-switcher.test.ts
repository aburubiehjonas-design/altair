import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PlatformAccessError, platformAccess } from "@/lib/services/platform/platform";
import { listSwitchTargets, startAssistance } from "@/lib/services/platform/platform-admin";
import { makeTenant, resetTestDatabase } from "./helpers";

const META = { ip: "203.0.113.11", userAgent: "vitest", reason: "Demande du restaurant" };
let A: Awaited<ReturnType<typeof makeTenant>>; // société ALTAIR (super-administrateur)
let H: Awaited<ReturnType<typeof makeTenant>>; // client HACCP + RH
let R: Awaited<ReturnType<typeof makeTenant>>; // client RH seul
let M: Awaited<ReturnType<typeof makeTenant>>; // client Marketing seul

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

  it("accès relu en base : seul le super-administrateur entre, plus aucun pôle (v0.525)", async () => {
    expect(await platformAccess(A.userId)).toEqual({ admin: true });
    expect(await platformAccess(R.userId)).toBeNull();
    await db.update(schema.users).set({ platformPurchasing: true }).where(eq(schema.users.id, R.userId));
    expect(await platformAccess(R.userId)).toBeNull();
    await expect(startAssistance(R.userId, H.org.id, META)).rejects.toBeInstanceOf(PlatformAccessError);
    await db.update(schema.users).set({ platformPurchasing: false }).where(eq(schema.users.id, R.userId));
  });

  it("assistance : le super-administrateur ouvre n'importe quel client actif", async () => {
    const s = await startAssistance(A.userId, R.org.id, META);
    expect(s.organizationId).toBe(R.org.id);
  });
});
