/** Sonde retirée, revenue, puis de nouveau muette : ce qui se relance et ce qui se dit (audit 360° 16, tours 133 à 135). */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, asc, eq, isNull } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { deleteEquipment, saveEquipment, setEquipmentArchived } from "@/lib/services/haccp/haccp-materiel";
import { createSensor, ingestSensorReading, setSensorArchived } from "@/lib/services/haccp/haccp-sensors";
import { runCorrectiveReminders } from "@/lib/services/haccp/haccp-corrective-rappels";
import { runHaccpAutomation } from "@/lib/services/haccp/haccp-corrective-auto";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, frigo: string, sonde: string, token: string, n: number;
const N = schema.notifications,
  CA = schema.haccpCorrectiveActions;
const T0 = new Date("2026-12-01T07:00:00Z");
const at = (h: number) => new Date(T0.getTime() + h * 3_600_000);
const fiche = (tempTracked = true) => ({
  establishmentId: est,
  name: `Frigo ${n}`,
  kind: "refrigerateur" as const,
  tempTracked,
  tempMin: "0",
  tempMax: "4",
});
const mesure = (h: number, temperature = "3") => ingestSensorReading(token, { temperature }, at(h));
let avant = new Set<string>();
const ecarts = async () =>
  (await db.select().from(CA).where(eq(CA.organizationId, A.org.id)).orderBy(asc(CA.detectedAt))).filter(
    (e) => !avant.has(e.id),
  );
const ouverts = async () => (await ecarts()).filter((e) => !e.closedAt).map((e) => e.source);
const alertes = async (kind: string) =>
  (
    await db
      .select({ id: N.id })
      .from(N)
      .where(and(eq(N.organizationId, A.org.id), eq(N.kind, kind)))
  ).length;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Sonde retirée");
  const co = await createCompany(A.ctx, { legalName: "Sonde SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Cuisine" })).id;
  n = 0;
});
beforeEach(async () => {
  await db.delete(N);
  await db.update(CA).set({ closedAt: new Date(), closedBy: A.userId, actionTaken: "Fait" }).where(isNull(CA.closedAt));
  // Un écart ne s'efface jamais (la base le refuse) : ceux des essais précédents sont écartés de la lecture.
  avant = new Set((await db.select({ id: CA.id }).from(CA)).map((e) => e.id));
  await db.update(schema.temperatureSensors).set({ archivedAt: new Date() });
  n++;
  frigo = (await saveEquipment(A.ctx, null, fiche())).id;
  const s = await createSensor(A.ctx, { equipmentId: frigo, name: `Sonde ${n}` });
  sonde = s.sensor.id;
  token = s.token;
  await mesure(0);
  await runHaccpAutomation(at(3));
  expect(await ouverts()).toEqual(["sonde_muette"]);
  expect(await alertes("sonde_muette")).toBe(1);
});
afterAll(async () => {
  await pool.end();
});

describe("appareil retiré (C16-275)", () => {
  it.each([
    ["Sonde retirée", () => setSensorArchived(A.ctx, sonde, true)],
    ["Équipement retiré", () => setEquipmentArchived(A.ctx, frigo, true)],
    ["Équipement retiré", () => deleteEquipment(A.ctx, frigo)],
    ["Suivi coupé", () => saveEquipment(A.ctx, frigo, fiche(false))],
  ])("%s : l'écart « muette » est clos avec sa raison, rien n'est relancé", async (label, retire) => {
    await retire();
    const [e] = await ecarts();
    expect(e).toMatchObject({ closedBy: A.userId, actionTaken: `${label} : ses mesures ne sont plus attendues.` });
    expect((await runCorrectiveReminders(at(30))).sent).toBe(0);
  });

  it("un écart de température reste à juger", async () => {
    await mesure(4, "12");
    await setSensorArchived(A.ctx, sonde, true);
    expect(await ouverts()).toEqual(["sonde_hors_plage"]);
  });
});

describe("sonde revenue", () => {
  it("l'écart reste ouvert sans être relancé ; toujours muette, il l'est (C16-277)", async () => {
    await mesure(4);
    expect((await runCorrectiveReminders(at(28))).sent).toBe(0);
    expect(await ouverts()).toEqual(["sonde_muette"]);
    await db
      .update(schema.temperatureSensors)
      .set({ lastSeenAt: at(0) })
      .where(eq(schema.temperatureSensors.id, sonde));
    expect((await runCorrectiveReminders(at(28))).sent).toBe(1);
  });

  it("de nouveau muette le lendemain : dit une fois, même si le premier écart n'est pas clos (C16-276)", async () => {
    await runHaccpAutomation(at(26));
    expect(await alertes("sonde_muette")).toBe(1); // même coupure
    await mesure(27);
    await runHaccpAutomation(at(28));
    expect(await alertes("sonde_muette")).toBe(1);
    // Même texte que la veille : l'horloge des essais les croirait envoyées à dix minutes d'intervalle.
    await db.update(N).set({ createdAt: at(3) });
    await runHaccpAutomation(at(30));
    await runHaccpAutomation(at(31));
    await runHaccpAutomation(at(50));
    expect(await alertes("sonde_muette")).toBe(2);
    expect(await ouverts()).toEqual(["sonde_muette", "sonde_muette"]);
  });
});
