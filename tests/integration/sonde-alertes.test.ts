import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import { createSensor, ingestSensorReading } from "@/lib/services/haccp/haccp-sensors";
import { closeCorrectiveAction } from "@/lib/services/haccp/haccp-corrective";
import { runHaccpAutomation } from "@/lib/services/haccp/haccp-corrective-auto";
import { settleSolvedAlerts } from "@/lib/services/core/notification-settle";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Alertes de sonde de bout en bout (audit 360°, chantier 16, tour 37). */
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, token: string, n: number;
const N = schema.notifications,
  CA = schema.haccpCorrectiveActions;
const T0 = new Date("2026-11-30T23:00:00Z"); // minuit à Paris
const at = (min: number) => new Date(T0.getTime() + min * 60_000);
const send = (min: number, temperature: string, extra = {}) =>
  ingestSensorReading(token, { temperature, ...extra }, at(min));
const alerts = async (kind = "temperature_hors_plage") =>
  (
    await db
      .select({ title: N.title })
      .from(N)
      .where(and(eq(N.organizationId, A.org.id), eq(N.kind, kind)))
      .orderBy(asc(N.createdAt))
  ).map((r) => r.title);

const addSensor = async () => {
  const name = `Frigo ${++n}`;
  const { id } = await saveEquipment(A.ctx, null, {
    establishmentId: est,
    name,
    kind: "refrigerateur",
    tempMin: "0",
    tempMax: "4",
  });
  return (await createSensor(A.ctx, { equipmentId: id, name: `Sonde ${n}` })).token;
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Sonde");
  const co = await createCompany(A.ctx, { legalName: "Sonde SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Cuisine" })).id;
  n = 0;
});
beforeEach(async () => {
  await db.delete(N);
  await db.update(schema.temperatureSensors).set({ archivedAt: new Date() });
  token = await addSensor();
});
afterAll(async () => {
  await pool.end();
});

describe("frigo qui reste hors plage", () => {
  it("personne n'a ouvert l'alerte : une seconde après une heure, une seule fois, urgente même la nuit", async () => {
    await send(0, "9");
    await send(30, "9");
    expect(await alerts()).toHaveLength(1);
    await send(61, "10");
    await send(90, "11");
    await send(200, "12");
    const got = await alerts();
    expect(got).toHaveLength(2);
    expect(got[1]).toContain(`Frigo ${n} : toujours hors plage depuis plus d'une heure (10 °C)`);
  });

  it("personne pour recevoir la seconde : elle part à la mesure suivante (C16-207)", async () => {
    await send(0, "9");
    await db.update(schema.users).set({ disabledAt: new Date() });
    expect(await send(61, "10")).toMatchObject({ stored: true });
    await db.update(schema.users).set({ disabledAt: null });
    expect(await alerts()).toHaveLength(1);
    await send(76, "10");
    expect(await alerts()).toHaveLength(2);
  });

  it("alerte ouverte par un responsable : pas de seconde", async () => {
    await send(0, "9");
    await db.update(N).set({ readAt: sql`${N.createdAt} + interval '1 minute'` });
    await send(61, "10");
    expect(await alerts()).toHaveLength(1);
  });

  it("dégivrage : revenu dans la plage puis ressorti, l'heure repart de zéro", async () => {
    await send(0, "9");
    await send(20, "3");
    await send(70, "8");
    await send(80, "8");
    expect(await alerts()).toHaveLength(1);
    await send(131, "8");
    expect(await alerts()).toHaveLength(2);
  });

  it("mesures anciennes renvoyées par la passerelle : pas de « toujours »", async () => {
    await send(300, "9", { measuredAt: at(0).toISOString() });
    await send(300, "9", { measuredAt: at(90).toISOString() });
    expect(await alerts()).toHaveLength(1);
  });
});

describe("frigo revenu dans sa plage (tour 175)", () => {
  const revenus = () => alerts("temperature_revenue");

  it("dit une fois, avec la durée et la température la plus haute, puis réglé quand l'écart est clos", async () => {
    await send(0, "3");
    expect(await revenus()).toEqual([]);
    await send(10, "7");
    await send(30, "9.5");
    await send(50, "3.2");
    await send(65, "3");
    expect(await revenus()).toEqual([`Frigo ${n} : revenu à 3,2 °C`]);
    const [row] = await db.select({ body: N.body }).from(N).where(eq(N.kind, "temperature_revenue"));
    expect(row!.body).toContain("Resté 40 min hors plage, jusqu'à 9,5 °C.");
    // Un cycle de dégivrage de plus sur le même écart ne sonne pas de nouveau.
    await send(80, "6");
    await send(90, "3");
    expect(await revenus()).toHaveLength(1);
    // Réglé quand plus aucun écart de sonde n'est ouvert dans le restaurant, ceux des autres essais compris.
    const open = await db
      .select({ id: CA.id })
      .from(CA)
      .where(and(eq(CA.source, "sonde_hors_plage"), sql`${CA.closedAt} is null`));
    for (const { id } of open)
      await closeCorrectiveAction(A.ctx, id, {
        immediateAction: "jetes",
        actionTaken: "Porte refermée, produits contrôlés",
      });
    await settleSolvedAlerts();
    const [after] = await db.select({ readAt: N.readAt }).from(N).where(eq(N.kind, "temperature_revenue"));
    expect(after!.readAt).not.toBeNull();
  });

  it("« toujours hors plage » reparti entre-temps : le second retour est dit aussi", async () => {
    await send(0, "9");
    await send(20, "3");
    await send(70, "8");
    await send(131, "8");
    await send(140, "2");
    expect(await revenus()).toHaveLength(2);
  });

  it("revenu, puis retombé en panne : « de nouveau hors plage » après une heure, même alerte lue (C16-363)", async () => {
    await send(0, "9");
    await send(61, "10"); // toujours
    await send(80, "3"); // revenu
    await db.update(N).set({ readAt: sql`${N.createdAt} + interval '1 minute'` });
    await send(120, "8");
    await send(150, "9");
    expect(await alerts()).toHaveLength(2);
    await send(181, "11");
    await send(240, "12");
    const got = await alerts();
    expect(got).toHaveLength(3);
    expect(got[2]).toContain(`Frigo ${n} : de nouveau hors plage depuis plus d'une heure (11 °C)`);
    await send(260, "3");
    await send(300, "7");
    await send(310, "3"); // dégivrage : rien de plus
    expect(await revenus()).toHaveLength(2);
    expect(await alerts()).toHaveLength(3);
  });

  it("mesures anciennes de la passerelle : rien", async () => {
    await send(300, "9", { measuredAt: at(0).toISOString() });
    await send(300, "3", { measuredAt: at(90).toISOString() });
    expect(await revenus()).toEqual([]);
  });
});

describe("sondes muettes", () => {
  it("un seul message par restaurant, tout de suite, puis réglé quand l'écart est clos", async () => {
    await send(0, "3");
    token = await addSensor();
    await send(0, "3");
    await runHaccpAutomation(at(125));
    await runHaccpAutomation(at(140));
    expect(await alerts("sonde_muette")).toEqual([expect.stringContaining("2 sondes n'envoient plus de mesure")]);
    const open = await db
      .select({ id: CA.id })
      .from(CA)
      .where(and(eq(CA.organizationId, A.org.id), inArray(CA.source, ["sonde_muette"]), sql`${CA.closedAt} is null`));
    expect(open).toHaveLength(2);
    for (const { id } of open) await closeCorrectiveAction(A.ctx, id, "Pile changée");
    await settleSolvedAlerts();
    const [row] = await db.select({ readAt: N.readAt }).from(N).where(eq(N.kind, "sonde_muette"));
    expect(row!.readAt).not.toBeNull();
  });
});

describe("sonde débranchée (appli HACCP, tour 185)", () => {
  it("85 puis −127 °C : rien au registre, personne n'est réveillé, puis la sonde est dite muette", async () => {
    await send(0, "3.4375");
    for (const [min, t] of [
      [10, "85"],
      [20, "-127"],
      [30, "85.0000"],
    ] as const)
      await expect(send(min, t)).rejects.toThrow(/débranchée|hors limites/);
    expect(await alerts()).toHaveLength(0);
    const [s] = await db
      .select({ id: schema.temperatureSensors.id, vue: schema.temperatureSensors.lastSeenAt })
      .from(schema.temperatureSensors)
      .where(sql`${schema.temperatureSensors.archivedAt} is null`);
    expect(s!.vue?.toISOString()).toBe(at(0).toISOString());
    const R = schema.temperatureReadings;
    const lus = await db.select({ t: R.temperature }).from(R).where(eq(R.sensorId, s!.id));
    expect(lus.map((r) => Number(r.t))).toEqual([3.4]);
    await runHaccpAutomation(at(200));
    expect(await alerts("sonde_muette")).toHaveLength(1);
  });
});
