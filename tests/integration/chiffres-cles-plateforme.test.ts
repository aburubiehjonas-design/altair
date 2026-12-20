import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { writeAudit } from "@/lib/services/core/audit";
import { PlatformAccessError } from "@/lib/services/platform/platform";
import { dataRoom, dataRoomCsv } from "@/lib/services/platform/data-room";
import { makeTenant, resetTestDatabase } from "./helpers";

// Lot A « rachat » (v0.661) : chiffres clés d'Admin ALTAIR. Comptes fictifs uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>;
let R: Awaited<ReturnType<typeof makeTenant>>;
let C: Awaited<ReturnType<typeof makeTenant>>;

const act = (orgId: string, userId: string | null, action: string, source = "web") =>
  withoutTenant(() =>
    writeAudit(db, { organizationId: orgId, userId, action, entityType: action.split(".")[0]!, source }),
  );

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("TEST");
  await db.update(schema.organizations).set({ isTest: true }).where(eq(schema.organizations.id, A.org.id));
  await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, A.userId));
  R = await makeTenant("Bistrot");
  C = await makeTenant("Café");
});
afterAll(async () => {
  await pool.end();
});

describe("chiffres clés (lot A rachat)", () => {
  it("compte les comptes réels et l'activité réelle seulement", async () => {
    const before = await dataRoom(A.userId);
    await act(R.org.id, R.userId, "temperature.record");
    await act(R.org.id, R.userId, "purchase_order.send");
    await act(R.org.id, null, "temperature.record"); // tablette appairée, sans personne
    await act(C.org.id, C.userId, "auth.login"); // connexion seule : pas une activité
    await act(C.org.id, null, "stock.recompute", "systeme"); // automatisme : pas une activité
    await act(A.org.id, A.userId, "employee.create"); // compte de test interne : exclu
    const d = await dataRoom(A.userId);

    expect(d.accounts.open).toBe(2);
    expect(d.active.orgs7).toBe(1);
    expect(d.active.people7).toBe(before.active.people7 + 1);
    const haccp = d.modules.find((m) => m.module === "HACCP")!;
    const achats = d.modules.find((m) => m.module === "Achats")!;
    const rh = d.modules.find((m) => m.module === "RH & Planning")!;
    expect(haccp.actions - (before.modules.find((m) => m.module === "HACCP")?.actions ?? 0)).toBe(2);
    expect(achats.orgs).toBe(1);
    expect(rh.actions).toBe(before.modules.find((m) => m.module === "RH & Planning")?.actions ?? 0);
    expect(d.weekly).toHaveLength(12);
    expect(d.weekly.at(-1)!.orgs).toBeGreaterThanOrEqual(1);

    const thisMonth = d.cohorts.at(-1)!;
    expect(thisMonth.size).toBe(2);
    expect(thisMonth.retention).toEqual([null, null, null]); // mois suivants pas encore atteints

    const csv = dataRoomCsv(d);
    expect(csv).toContain("Comptes ouverts;2");
    expect(csv).toContain("Donnée manquante");
    expect(csv).not.toContain("Bistrot");
  });

  it("réservé au super-administrateur", async () => {
    await expect(dataRoom(R.userId)).rejects.toBeInstanceOf(PlatformAccessError);
  });
});
