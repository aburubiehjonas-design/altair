import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { writeAudit } from "@/lib/services/core/audit";
import { PlatformAccessError } from "@/lib/services/platform/platform";
import { OUTSIDE_ACTIONS, dataRoom, dataRoomCsv, moduleOfAction } from "@/lib/services/platform/data-room";
import { PURGED_SIGNUP_NAME } from "@/lib/platform/client-filters";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { insertUser } from "@/lib/services/core/auth";
import { runCube } from "@/lib/services/platform/db-cube";
import { dbSources } from "@/lib/services/platform/db-explorer";
import { clientUsage } from "@/lib/services/platform/platform-accounts";
import { tabletDeviceEmail, tabletPersonEmail } from "@/lib/services/account/tablet-people";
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

  it("un rappel envoyé à heure fixe n'est pas de l'activité, et se lit « Automatique » (C14-134)", async () => {
    const before = await dataRoom(A.userId);
    await act(C.org.id, C.userId, "treasury.reminder", "planificateur");
    await act(C.org.id, null, "stock.recompute", "systeme");
    const after = await dataRoom(A.userId);
    expect(after.active.orgs7).toBe(before.active.orgs7);
    expect(after.weekly.at(-1)!.orgs).toBe(before.weekly.at(-1)!.orgs);

    const cube = await runCube(A.userId, { sujet: "activite", lignes: "canal", org: C.org.id });
    const labels = cube.rows.map((r) => r.label);
    expect(labels.filter((l) => l === "Automatique")).toHaveLength(1);
    expect(labels).not.toContain("planificateur");

    const { channels } = await dbSources(A.userId);
    const sources = channels.map((c) => c.source);
    expect(sources).not.toContain("planificateur");
    expect(new Set(sources).size).toBe(sources.length);
  });

  it("le geste d'un client, d'un fournisseur ou d'un capteur ne rend pas le restaurant actif (C14-135)", async () => {
    const before = await dataRoom(A.userId);
    for (const action of OUTSIDE_ACTIONS) await act(C.org.id, null, action);
    await act(C.org.id, A.userId, "feedback.close_without_answer"); // ALTAIR classe un message (C14-136)
    expect((await dataRoom(A.userId)).active.orgs7).toBe(before.active.orgs7);
    await act(C.org.id, C.userId, "reservation.status"); // le même geste, fait par l'équipe
    expect((await dataRoom(A.userId)).active.orgs7).toBe(before.active.orgs7 + 1);
  });

  it("une tablette n'est pas une personne ; un salarié sur deux tablettes compte une fois (C14-128)", async () => {
    const before = await dataRoom(A.userId);
    const cube = async () =>
      Number(
        (await runCube(A.userId, { mesure: "personnes", lignes: "client", colonnes: "role", org: R.org.id })).total ??
          0,
      );
    const cubeBefore = await cube();
    const usageBefore = (await clientUsage(A.userId, R.org.id)).people30;
    const company = await createCompany(R.ctx, { legalName: "Bistrot SAS" });
    const place = await createEstablishment(R.ctx, { companyId: company.id, name: "Bistrot" });
    const fiche = { organizationId: R.org.id, establishmentId: place.id, team: "cuisine" as const };
    const [linked, alone] = await db
      .insert(schema.employees)
      .values([
        {
          ...fiche,
          registryNumber: 1,
          birthName: "Essai",
          firstName: "Léa",
          lastName: "Essai",
          userId: R.userId,
        },
        {
          ...fiche,
          registryNumber: 2,
          birthName: "Essai",
          firstName: "Tom",
          lastName: "Essai",
        },
      ])
      .returning({ id: schema.employees.id });
    const [t1, t2] = [crypto.randomUUID(), crypto.randomUUID()];
    for (const email of [
      tabletDeviceEmail(t1),
      tabletPersonEmail(t1, linked!.id),
      tabletPersonEmail(t1, alone!.id),
      tabletPersonEmail(t2, alone!.id),
    ]) {
      const u = await insertUser(db, {
        email,
        displayName: "Tablette",
        disabled: true,
        createdByOrganizationId: R.org.id,
      });
      await act(R.org.id, u.id, "temperature.record", "tablette");
    }
    const d = await dataRoom(A.userId);
    // Léa est déjà comptée par son propre compte (R) ; il ne reste que Tom.
    expect(d.active.people30).toBe(before.active.people30 + 1);
    expect((await clientUsage(A.userId, R.org.id)).people30).toBe(usageBefore + 1);
    expect(await cube()).toBe(cubeBefore + 1);
    const byRole = await runCube(A.userId, { mesure: "evenements", lignes: "role", colonnes: "mois", org: R.org.id });
    expect(byRole.rows.find((r) => r.label === "Tablette partagée")?.total).toBe("4");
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
    // Suppression prévue : une seule fois, dans les fermetures, comme sur la page Clients (C14-240).
    const closing = (at: Date | null) =>
      db.update(schema.organizations).set({ closureRequestedAt: at }).where(eq(schema.organizations.id, S.org.id));
    await closing(new Date());
    expect((await dataRoom(A.userId)).accounts).toMatchObject({
      suspended: before.accounts.suspended,
      closing: before.accounts.closing + 1,
    });
    await closing(null);
    expect(moduleOfAction("duerp.unit_update")).toBe("Administratif");
    const csv = dataRoomCsv(d);
    expect(csv).toContain(`Dont suspendus (hors fermetures demandées);${d.accounts.suspended}`);
    expect(csv).toContain(`${d.weekly.at(-1)!.week} (en cours);`);
    expect(csv).toContain(`${d.churn.at(-1)!.month} (en cours);`);
    expect(csv).not.toContain(`${d.weekly.at(-2)!.week} (en cours);`);
  });

  it("réservé au super-administrateur", async () => {
    await expect(dataRoom(R.userId)).rejects.toBeInstanceOf(PlatformAccessError);
  });
});
