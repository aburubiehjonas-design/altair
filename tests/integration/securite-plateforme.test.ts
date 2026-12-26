import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { login } from "@/lib/services/core/auth";
import { PlatformAccessError } from "@/lib/services/platform/platform";
import { startAssistance } from "@/lib/services/platform/platform-admin";
import { securityOverview } from "@/lib/services/platform/security-overview";
import { makeTenant, resetTestDatabase } from "./helpers";

// Audit cyber v0.610 (CY-16) : tableau de bord sécurité de l'administrateur ALTAIR. Comptes fictifs uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>;
let R: Awaited<ReturnType<typeof makeTenant>>;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("TEST");
  await db.update(schema.organizations).set({ isTest: true }).where(eq(schema.organizations.id, A.org.id));
  await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, A.userId));
  R = await makeTenant("Bistrot");
});
afterAll(async () => {
  await pool.end();
});

describe("tableau de bord sécurité (CY-16)", () => {
  it("compte les échecs de connexion et liste les assistances avec leur motif", async () => {
    await login("inconnu@test.local", "Mauvais-mot-2-passe", { ip: "198.51.100.40", userAgent: "vitest" });
    await startAssistance(A.userId, R.org.id, { ip: "203.0.113.9", userAgent: "vitest", reason: "Appel du gérant" });
    const o = await securityOverview(A.userId);
    expect(o.failedLogins.day).toBeGreaterThanOrEqual(1);
    const assist = o.events.find((e) => e.action === "platform.assistance_start");
    expect(assist?.count).toBe(1);
    expect(o.assistances[0]).toMatchObject({ organization: R.org.name, reason: "Appel du gérant" });
    // Le code de secours et le retrait de la double authentification de l'administrateur se voient ici (C14-047).
    const codes = o.events.map((e) => e.action);
    expect(codes).toEqual(expect.arrayContaining(["auth.recovery_code_used", "account.mfa_disabled"]));
    expect(o.events.find((e) => e.action === "auth.suspended")!.label).toContain("Connexions refusées");
    expect(o.nextVersion).toMatch(/^\d+\.\d+\.\d+/);
  });

  it("compare la semaine à l'habitude des quatre semaines d'avant (C14-199)", async () => {
    const jour = (n: number) => new Date(Date.now() - n * 86_400_000);
    const ligne = (createdAt: Date) => ({
      organizationId: R.org.id,
      userId: R.userId,
      action: "auth.new_device",
      entityType: "user",
      entityId: R.userId,
      createdAt,
    });
    // 8 il y a dix jours (2 par semaine en moyenne), 1 trop ancienne pour compter, 3 cette semaine.
    await db
      .insert(schema.auditLog)
      .values([...Array(8).fill(jour(10)), jour(60), ...Array(3).fill(jour(1))].map(ligne));
    const o = await securityOverview(A.userId);
    expect(o.events.find((e) => e.action === "auth.new_device")).toMatchObject({ count: 3, usual: 2, watch: false });
    expect(o.assistances[0]!.organizationId).toBe(R.org.id);
  });

  it("réservé au super-administrateur", async () => {
    await expect(securityOverview(R.userId)).rejects.toBeInstanceOf(PlatformAccessError);
  });
});
