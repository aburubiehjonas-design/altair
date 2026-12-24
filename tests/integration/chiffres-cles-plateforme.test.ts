import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { writeAudit } from "@/lib/services/core/audit";
import { PlatformAccessError } from "@/lib/services/platform/platform";
import { dataRoom, dataRoomCsv, moduleOfAction } from "@/lib/services/platform/data-room";
import { PURGED_SIGNUP_NAME } from "@/lib/platform/client-filters";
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

  it("s'inscrire et choisir ses modules n'est pas utiliser ALTAIR (C14-065)", async () => {
    const N = await makeTenant("Nouveau");
    await db
      .update(schema.organizations)
      .set({ createdVia: "inscription", modulesChosenAt: new Date() })
      .where(eq(schema.organizations.id, N.org.id));
    const before = await dataRoom(A.userId);
    for (const a of ["organization.create", "company.create", "establishment.create", "organization.module_packs"])
      await act(N.org.id, N.userId, a);
    let d = await dataRoom(A.userId);
    const step = (key: string) => d.funnel.find((f) => f.key === key)!.n;
    expect([step("modules"), step("premiere"), step("actifs")]).toEqual([1, 0, 0]);
    expect(d.active).toEqual(before.active);
    await act(N.org.id, N.userId, "temperature.record");
    d = await dataRoom(A.userId);
    expect([step("premiere"), step("actifs")]).toEqual([1, 1]);
    expect(d.active.orgs7).toBe(before.active.orgs7 + 1);
  });

  it("rétention : un mois entamé n'est pas encore mesuré (C14-066)", async () => {
    await db
      .update(schema.organizations)
      .set({ createdAt: new Date("2026-10-10T10:00:00Z") })
      .where(eq(schema.organizations.id, C.org.id));
    const cohort = async (now: string) =>
      (await dataRoom(A.userId, db, new Date(now))).cohorts.find((c) => c.month === "2026-10")!.retention;
    expect(await cohort("2026-11-02T10:00:00Z")).toEqual([null, null, null]);
    expect(await cohort("2026-12-02T10:00:00Z")).toEqual([0, null, null]);
  });

  it("personnes rattachées : ni compte désactivé ni inscription effacée ; suspendus et DUERP comptés (C14-078, 079)", async () => {
    const before = await dataRoom(A.userId);
    const P = await makeTenant("Parti");
    const S = await makeTenant("Suspendu");
    const E = await makeTenant("Effacé");
    const people = async () => (await dataRoom(A.userId)).accounts.people - before.accounts.people;
    expect(await people()).toBe(3);
    await db.update(schema.users).set({ disabledAt: new Date() }).where(eq(schema.users.id, P.userId));
    await db
      .update(schema.organizations)
      .set({ name: PURGED_SIGNUP_NAME })
      .where(eq(schema.organizations.id, E.org.id));
    expect(await people()).toBe(1);
    await db.update(schema.organizations).set({ suspendedAt: new Date() }).where(eq(schema.organizations.id, S.org.id));
    const d = await dataRoom(A.userId);
    expect(d.accounts.suspended).toBe(before.accounts.suspended + 1);
    expect(moduleOfAction("duerp.unit_update")).toBe("Administratif");
    const csv = dataRoomCsv(d);
    expect(csv).toContain(`Dont suspendus;${d.accounts.suspended}`);
    expect(csv).toContain(`${d.weekly.at(-1)!.week} (en cours);`);
    expect(csv).toContain(`${d.churn.at(-1)!.month} (en cours);`);
    expect(csv).not.toContain(`${d.weekly.at(-2)!.week} (en cours);`);
  });

  it("réservé au super-administrateur", async () => {
    await expect(dataRoom(R.userId)).rejects.toBeInstanceOf(PlatformAccessError);
  });
});
