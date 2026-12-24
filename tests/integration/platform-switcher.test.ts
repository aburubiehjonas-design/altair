import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PURGED_SIGNUP_NAME } from "@/lib/platform/client-filters";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PlatformAccessError, platformAccess } from "@/lib/services/platform/platform";
import { endAssistance, listSwitchTargets, startAssistance } from "@/lib/services/platform/platform-admin";
import { assistanceAdmin, isPlatformAdmin } from "@/lib/services/platform/platform";
import { createSession, getSession, keepAdminSessionUntil } from "@/lib/services/core/auth";
import { listUserOrganizations } from "@/lib/services/core/access";
import { moveSessionToOrganization, organizationModulePacks } from "@/lib/services/account/session-organization";
import { withTenant } from "@/lib/db/tenant";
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

  it("une inscription effacée n'y figure pas (C14-027)", async () => {
    await db
      .update(schema.organizations)
      .set({ name: PURGED_SIGNUP_NAME })
      .where(eq(schema.organizations.id, M.org.id));
    expect((await listSwitchTargets(A.userId)).map((x) => x.id)).not.toContain(M.org.id);
    await db.update(schema.organizations).set({ name: "Café" }).where(eq(schema.organizations.id, M.org.id));
  });

  it("beaucoup de clients : liste bornée, le reste se trouve par le nom du client ou du restaurant (C14-041)", async () => {
    const premier = await listSwitchTargets(A.userId, { limit: 1 });
    expect(premier.map((x) => x.name)).toEqual(["Bistrot"]);
    expect((await listSwitchTargets(A.userId, { q: "CAFE" })).map((x) => x.id)).toEqual([M.org.id]);
    const [societe] = await db
      .insert(schema.companies)
      .values({ organizationId: H.org.id, legalName: "Rive" })
      .returning();
    await db
      .insert(schema.establishments)
      .values({ organizationId: H.org.id, companyId: societe!.id, name: "Le Petit Zinc" });
    expect((await listSwitchTargets(A.userId, { q: "petit zinc" })).map((x) => x.id)).toEqual([H.org.id]);
    // Les jokers de la base sont cherchés comme du texte.
    expect(await listSwitchTargets(A.userId, { q: "%" })).toEqual([]);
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

/**
 * v0.798.1 : dans une action, la requête est liée au restaurant ouvert (RLS) avant la relecture de la session. Depuis la
 * migration 0291, l'administrateur (pas membre du client) y devenait invisible : « Enregistrer les modules » déconnectait
 * et le sélecteur répondait « Accès refusé ».
 */
describe("assistance pendant une requête liée au client (RLS)", () => {
  it("la session d'assistance et l'administrateur restent reconnus après un enregistrement", async () => {
    const s = await startAssistance(A.userId, R.org.id, META);
    await withTenant(R.org.id, async () => {
      expect((await getSession(s.token))?.session.impersonatorUserId).toBe(A.userId);
      expect((await assistanceAdmin(A.userId))?.adminId).toBe(A.userId);
      expect(await isPlatformAdmin(A.userId)).toBe(true);
      expect(await isPlatformAdmin(R.userId)).toBe(false);
    });
  });

  it("retour sur ALTAIR et passage à un autre client", async () => {
    const own = await createSession(A.userId, META);
    const s = await startAssistance(A.userId, R.org.id, { ...META, fromToken: own.token });
    await withTenant(R.org.id, async () => {
      const mine = await getSession(own.token);
      expect(mine?.user.id).toBe(A.userId);
      expect(await keepAdminSessionUntil(own.token, s.expiresAt)).not.toBeNull();
      expect((await listUserOrganizations(A.userId)).map((o) => o.id)).toEqual([A.org.id]);
      expect(await organizationModulePacks(H.org.id)).toEqual(["haccp", "rh"]);
      const next = await startAssistance(A.userId, H.org.id, { ...META, fromToken: s.token });
      expect(next.organizationId).toBe(H.org.id);
      expect(await endAssistance(s.token, META)).toBe(A.userId);
      await moveSessionToOrganization({
        sessionId: mine!.session.id,
        userId: A.userId,
        organizationId: A.org.id,
      });
    });
    expect((await getSession(own.token))?.session.organizationId).toBe(A.org.id);
  });

  it("un compte membre de deux sociétés passe de l'une à l'autre", async () => {
    await db.insert(schema.memberships).values({ organizationId: H.org.id, userId: R.userId, role: "manager" });
    const own = await createSession(R.userId, META);
    const id = (await getSession(own.token))!.session.id;
    await withTenant(R.org.id, () =>
      moveSessionToOrganization({ sessionId: id, userId: R.userId, organizationId: H.org.id }),
    );
    expect((await getSession(own.token))?.session.organizationId).toBe(H.org.id);
    await expect(
      withTenant(R.org.id, () =>
        moveSessionToOrganization({ sessionId: id, userId: R.userId, organizationId: M.org.id }),
      ),
    ).rejects.toThrow(/pas membre/);
  });
});
