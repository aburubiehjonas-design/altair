import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PlatformAccessError } from "@/lib/services/platform/platform";
import {
  allWeekPlannings,
  haccpOverview,
  listAllClockEvents,
  listAllCorrectiveActions,
  listAllEmployees,
  listAllReadings,
  listAllReviews,
  listOversightPlaces,
  marketingOverview,
} from "@/lib/services/platform/platform-oversight";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let R: Awaited<ReturnType<typeof makeTenant>>;
let H: Awaited<ReturnType<typeof makeTenant>>;
let estR: string, estH: string, empR: string;
const now = new Date("2026-12-10T12:00:00Z");

async function est(t: typeof A, name: string) {
  const co = await createCompany(t.ctx, { legalName: `${name} SAS` });
  return (await createEstablishment(t.ctx, { companyId: co.id, name })).id;
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("ALTAIR");
  await db.update(schema.organizations).set({ isTest: true }).where(eq(schema.organizations.id, A.org.id));
  await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, A.userId));
  R = await makeTenant("Bistrot");
  await db
    .update(schema.organizations)
    .set({ modulePacks: ["rh", "marketing"] })
    .where(eq(schema.organizations.id, R.org.id));
  H = await makeTenant("Brasserie");
  await db
    .update(schema.organizations)
    .set({ modulePacks: ["haccp"] })
    .where(eq(schema.organizations.id, H.org.id));
  estR = await est(R, "Bastille");
  estH = await est(H, "Gare");

  // HACCP chez la Brasserie : deux relevés (un non conforme), un nettoyage, une réception refusée, une action ouverte.
  const [fridge] = await db
    .insert(schema.equipment)
    .values({
      organizationId: H.org.id,
      establishmentId: estH,
      name: "Frigo 1",
      kind: "refrigerateur",
      tempMin: "0",
      tempMax: "4",
      createdBy: H.userId,
    })
    .returning();
  await db.insert(schema.temperatureReadings).values([
    {
      organizationId: H.org.id,
      establishmentId: estH,
      equipmentId: fridge!.id,
      readAt: new Date("2026-12-09T08:00:00Z"),
      temperature: "3.0",
      tempMin: "0",
      tempMax: "4",
      conform: true,
      recordedBy: H.userId,
    },
    {
      organizationId: H.org.id,
      establishmentId: estH,
      equipmentId: fridge!.id,
      readAt: new Date("2026-12-09T18:00:00Z"),
      temperature: "7.5",
      tempMin: "0",
      tempMax: "4",
      conform: false,
      correctiveAction: "Produits jetés",
      recordedBy: H.userId,
    },
    {
      organizationId: H.org.id,
      establishmentId: estH,
      equipmentId: fridge!.id,
      readAt: new Date("2026-11-01T08:00:00Z"),
      temperature: "2.0",
      conform: true,
      recordedBy: H.userId,
    },
  ]);
  const [zone] = await db
    .insert(schema.cleaningZones)
    .values({ organizationId: H.org.id, establishmentId: estH, name: "Cuisine" })
    .returning();
  const [task] = await db
    .insert(schema.cleaningTasks)
    .values({ organizationId: H.org.id, zoneId: zone!.id, name: "Plan de travail", frequency: "jour" })
    .returning();
  await db.insert(schema.cleaningRecords).values({
    organizationId: H.org.id,
    establishmentId: estH,
    taskId: task!.id,
    doneAt: new Date("2026-12-08T22:00:00Z"),
    recordedBy: H.userId,
  });
  await db.insert(schema.receptionControls).values({
    organizationId: H.org.id,
    establishmentId: estH,
    supplierName: "Boucherie",
    receivedAt: new Date("2026-12-09T07:00:00Z"),
    conform: false,
    decision: "refuse",
    correctiveAction: "Renvoyé",
    recordedBy: H.userId,
  });
  await db.insert(schema.haccpCorrectiveActions).values({
    organizationId: H.org.id,
    establishmentId: estH,
    source: "manuel",
    title: "Frigo 1 trop chaud",
    createdBy: H.userId,
  });

  // RH chez le Bistrot : un salarié avec contrat, deux shifts, une absence, un pointage.
  const [e] = await db
    .insert(schema.employees)
    .values({
      organizationId: R.org.id,
      establishmentId: estR,
      team: "Salle",
      registryNumber: 1,
      firstName: "Léa",
      birthName: "Martin",
      lastName: "Martin",
      socialSecurityEnc: "secret",
    })
    .returning();
  empR = e!.id;
  await db.insert(schema.employeeContracts).values({
    organizationId: R.org.id,
    employeeId: empR,
    kind: "cdi",
    startDate: "2026-01-05",
    position: "Serveur",
    weeklyHours: "35.00",
    createdBy: R.userId,
  });
  await db.insert(schema.shifts).values([
    {
      organizationId: R.org.id,
      establishmentId: estR,
      employeeId: empR,
      team: "Salle",
      date: "2026-12-07",
      startTime: "11:00",
      endTime: "15:00",
      createdBy: R.userId,
    },
    {
      organizationId: R.org.id,
      establishmentId: estR,
      employeeId: empR,
      team: "Salle",
      date: "2026-12-08",
      startTime: "18:00",
      endTime: "23:00",
      breakMinutes: 30,
      createdBy: R.userId,
    },
    {
      organizationId: R.org.id,
      establishmentId: estR,
      employeeId: null,
      team: "Cuisine",
      date: "2026-12-09",
      startTime: "09:00",
      endTime: "14:00",
      createdBy: R.userId,
    },
    {
      organizationId: R.org.id,
      establishmentId: estR,
      employeeId: empR,
      team: "Salle",
      date: "2026-12-14",
      startTime: "11:00",
      endTime: "15:00",
      createdBy: R.userId,
    },
  ]);
  await db.insert(schema.planningAbsences).values({
    organizationId: R.org.id,
    employeeId: empR,
    date: "2026-12-10",
    kind: "repos_hebdo",
    createdBy: R.userId,
  });
  await db.insert(schema.clockEvents).values({
    organizationId: R.org.id,
    establishmentId: estR,
    employeeId: empR,
    kind: "in",
    at: new Date("2026-12-07T10:58:00Z"),
    day: "2026-12-07",
    source: "borne",
    createdBy: R.userId,
  });

  // Marketing chez le Bistrot : deux avis (un sans réponse).
  await db.insert(schema.reviews).values([
    {
      organizationId: R.org.id,
      establishmentId: estR,
      source: "google",
      reviewedOn: "2026-12-01",
      rating: 5,
      text: "Parfait",
      fingerprint: "a",
      replyText: "Merci !",
      createdBy: R.userId,
    },
    {
      organizationId: R.org.id,
      establishmentId: estR,
      source: "google",
      reviewedOn: "2026-12-02",
      rating: 4,
      text: "Bien",
      fingerprint: "b",
      createdBy: R.userId,
    },
  ]);
});
afterAll(async () => {
  await pool.end();
});

describe("vue globale du compte ALTAIR, module par module (v0.330)", () => {
  it("HACCP : une ligne par établissement sur 7 jours, relevés et actions correctives de tous les clients", async () => {
    const rows = await haccpOverview(A.userId, { establishmentId: estH }, now);
    expect(rows).toEqual([
      expect.objectContaining({
        establishmentName: "Gare",
        organizationName: "Brasserie",
        readings: 2,
        nonConform: 1,
        cleanings: 1,
        receptions: 1,
        refused: 1,
        openActions: 1,
      }),
    ]);
    expect(
      (await listAllReadings(A.userId, { status: "non" })).map((r) => [
        r.establishmentName,
        r.equipmentName,
        r.temperature,
        r.correctiveAction,
      ]),
    ).toEqual([["Gare", "Frigo 1", "7.5", "Produits jetés"]]);
    expect((await listAllReadings(A.userId, { organizationId: H.org.id })).length).toBe(3);
    expect((await listAllCorrectiveActions(A.userId, { status: "ouvertes" })).map((a) => a.title)).toEqual([
      "Frigo 1 trop chaud",
    ]);
    expect(await listAllCorrectiveActions(A.userId, { status: "fermees" })).toEqual([]);
  });

  it("RH & Planning : salariés avec leur contrat (sans données sensibles), plannings de la semaine, pointages du jour", async () => {
    const emps = await listAllEmployees(A.userId, {}, "2026-12-10");
    expect(emps).toEqual([
      {
        id: empR,
        organizationName: "Bistrot",
        establishmentName: "Bastille",
        name: "Léa Martin",
        team: "Salle",
        position: "Serveur",
        contractKind: "cdi",
        weeklyHours: "35.00",
        startDate: "2026-01-05",
        endDate: null,
        hasAccount: false,
      },
    ]);
    expect(JSON.stringify(emps)).not.toContain("secret");
    const [p] = await allWeekPlannings(A.userId, "2026-12-07", { establishmentId: estR });
    expect(p!.rows.map((r) => [r.name, r.team, r.minutes])).toEqual([
      ["Non attribué", "Cuisine", 300],
      ["Léa Martin", "Salle", 240 + 270],
    ]);
    const lea = p!.rows.find((r) => r.employeeId === empR)!;
    expect(lea.days[0]!.shifts).toEqual([{ start: "11:00", end: "15:00", tag: null }]);
    expect(lea.days[3]!.absence).toBe("repos_hebdo");
    expect(p!.minutes).toBe(810);
    expect(await allWeekPlannings(A.userId, "pas-une-date")).toEqual([]);
    expect((await listAllClockEvents(A.userId, "2026-12-07")).map((c) => [c.employeeName, c.kind])).toEqual([
      ["Léa Martin", "in"],
    ]);
  });

  it("Marketing : avis et note moyenne par établissement (texte, sans flottant)", async () => {
    const [m] = await marketingOverview(A.userId, { organizationId: R.org.id });
    expect(m).toEqual(
      expect.objectContaining({ establishmentName: "Bastille", reviews: 2, rating: "4.5", unanswered: 1, files: 0 }),
    );
    expect((await listAllReviews(A.userId, { status: "sans-reponse" })).map((r) => r.text)).toEqual(["Bien"]);
  });

  it("pôles : chacun ne voit que les clients de son module ; un compte sans pôle est refusé", async () => {
    await db.update(schema.users).set({ platformHaccp: true }).where(eq(schema.users.id, R.userId));
    expect((await listOversightPlaces(R.userId, "haccp")).map((p) => p.organizationName)).toEqual(["Brasserie"]);
    expect((await haccpOverview(R.userId, {}, now)).map((r) => r.establishmentName)).toEqual(["Gare"]);
    await expect(listAllEmployees(R.userId)).rejects.toBeInstanceOf(PlatformAccessError);
    await expect(marketingOverview(H.userId)).rejects.toBeInstanceOf(PlatformAccessError);
    await db
      .update(schema.users)
      .set({ platformHaccp: false, platformRh: true, platformClients: [H.org.id] })
      .where(eq(schema.users.id, R.userId));
    // Restaurants confiés : le Bistrot (RH) n'en fait pas partie.
    expect(await listAllEmployees(R.userId)).toEqual([]);
    await db.update(schema.users).set({ platformClients: null }).where(eq(schema.users.id, R.userId));
    expect((await listAllEmployees(R.userId)).map((e) => e.name)).toEqual(["Léa Martin"]);
  });
});
