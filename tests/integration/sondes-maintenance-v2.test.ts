import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createUser } from "@/lib/services/auth";
import { createCompany, createEstablishment } from "@/lib/services/structure";
import { listReadings, saveEquipment } from "@/lib/services/haccp";
import {
  createGateway, createSensor, excursionToMaintenance, ingestGatewayPayload, ingestSensorReading, listExcursions, listGateways, listSensors, sensorDataGaps, SensorAuthError, updateSensorSettings,
} from "@/lib/services/haccp-sensors";
import { listCorrectiveActions, runHaccpAutomation } from "@/lib/services/haccp-corrective";
import { recordIntervention, reportIssue, saveEquipmentDetails } from "@/lib/services/maintenance";
import { addQuote, maintenanceCostReport, setMaintenanceBudget } from "@/lib/services/maintenance-repairs";
import { GENERAL_EQUIPMENT_NAME, issueSignals, reportMaintenanceFromFlash } from "@/lib/services/maintenance-flash";
import { GET as gatewayGet, POST as gatewayPost } from "@/app/api/haccp/sondes/[vendor]/[token]/route";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, frigo: string, congel: string, four: string, chef: AccessContext, staff: AccessContext;
const T0 = new Date("2026-12-04T09:00:00Z");
const mins = (n: number) => new Date(T0.getTime() + n * 60_000);
const bell = (userId: string, kind: string) => db.select().from(schema.notifications).where(and(eq(schema.notifications.userId, userId), eq(schema.notifications.kind, kind)));

async function member(orgId: string, name: string, role: "staff" | "chef"): Promise<AccessContext> {
  const userId = await createUser({ email: `${name}@v2.test.local`, displayName: name, password: "MotDePasseTest-123" });
  await db.insert(schema.memberships).values({ userId, organizationId: orgId, role });
  return { userId, organizationId: orgId, role, establishmentIds: null };
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Sondes");
  B = await makeTenant("Autres");
  const co = await createCompany(A.ctx, { legalName: "Sondes SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie" })).id;
  frigo = (await saveEquipment(A.ctx, null, { establishmentId: est, name: "Frigo 1", kind: "refrigerateur", tempMin: "0", tempMax: "4" })).id;
  congel = (await saveEquipment(A.ctx, null, { establishmentId: est, name: "Congélateur", kind: "congelateur", tempMax: "-18" })).id;
  four = (await saveEquipment(A.ctx, null, { establishmentId: est, name: "Four mixte", kind: "four", tempTracked: false })).id;
  chef = await member(A.org.id, "chefv2", "chef");
  staff = await member(A.org.id, "serveurv2", "staff");
});
afterAll(async () => { await pool.end(); });

describe("thermomètres connectés : délai de tolérance, durée, pile", () => {
  let token: string, sensorId: string;
  it("délai de tolérance : relevé non conforme gardé tout de suite, alerte seulement après 30 min hors plage", async () => {
    const r = await createSensor(A.ctx, { equipmentId: frigo, name: "Sonde frigo", alertAfterMinutes: 30 });
    token = r.token; sensorId = r.sensor.id;
    await db.update(schema.temperatureSensors).set({ createdAt: mins(-60) }).where(eq(schema.temperatureSensors.id, sensorId));
    await ingestSensorReading(token, { temperature: "3.0" }, T0);
    const a = await ingestSensorReading(token, { temperature: "6.5" }, mins(10));
    expect(a).toMatchObject({ stored: true, conform: false, correctiveActionId: null });
    expect(await listCorrectiveActions(A.ctx, [est])).toHaveLength(0);
    expect(await ingestSensorReading(token, { temperature: "7.8" }, mins(25))).toMatchObject({ correctiveActionId: null });
    const c = await ingestSensorReading(token, { temperature: "7.1" }, mins(41));
    expect(c.correctiveActionId).toBeTruthy();
    const open = await listCorrectiveActions(A.ctx, [est]);
    expect(open).toHaveLength(1);
    expect(open[0]!.action.title).toContain("depuis 31 min");
    // Notification immédiate aux responsables HACCP (direction, chef), pas au serveur.
    expect(await bell(A.userId, "temperature_hors_plage")).toHaveLength(1);
    expect(await bell(chef.userId, "temperature_hors_plage")).toHaveLength(1);
    expect(await bell(staff.userId, "temperature_hors_plage")).toHaveLength(0);
    // Pas de seconde alerte pendant le même dépassement.
    await ingestSensorReading(token, { temperature: "8.0" }, mins(45));
    expect(await bell(A.userId, "temperature_hors_plage")).toHaveLength(1);
  });
  it("dépassement : début, pic, durée, fin au retour dans la plage (même mesure non gardée)", async () => {
    await ingestSensorReading(token, { temperature: "3.5" }, mins(50));
    const [x] = await listExcursions(A.ctx, est, {}, mins(60));
    expect(x!.ongoing).toBe(false);
    expect(x!.minutes).toBe(40);
    expect(x!.x.peakTemperature).toBe("8.0");
    expect(x!.x.outCount).toBe(4);
    expect(x!.x.correctiveActionId).toBeTruthy();
  });
  it("dépassement court sous la tolérance : tracé, sans alerte ni action corrective", async () => {
    await ingestSensorReading(token, { temperature: "5.0" }, mins(70));
    await ingestSensorReading(token, { temperature: "3.0" }, mins(75));
    const list = await listExcursions(A.ctx, est, {}, mins(80));
    expect(list).toHaveLength(2);
    expect(list[0]!.x).toMatchObject({ alertedAt: null, correctiveActionId: null });
    expect(list[0]!.minutes).toBe(5);
  });
  it("pile faible : une notification, valeur transmise jamais estimée", async () => {
    await ingestSensorReading(token, { temperature: "3.0", batteryPct: 15, signalPct: 60 }, mins(90));
    await ingestSensorReading(token, { temperature: "3.1", batteryPct: 14 }, mins(110));
    expect(await bell(A.userId, "sonde_pile_faible")).toHaveLength(1);
    const [s] = await listSensors(A.ctx, est, mins(111));
    expect(s!.sensor).toMatchObject({ batteryPct: 14, signalPct: 60 });
    expect(s!.lowBattery).toBe(true);
  });
  it("réglages : seule la direction ou le chef ; intervalle plus court que le délai « muette »", async () => {
    await expect(updateSensorSettings(staff, sensorId, { keepEveryMinutes: 15, alertAfterMinutes: 0, silentAfterMinutes: 60 })).rejects.toThrow(PermissionDeniedError);
    await expect(updateSensorSettings(chef, sensorId, { keepEveryMinutes: 90, alertAfterMinutes: 0, silentAfterMinutes: 60 })).rejects.toThrow(/plus court/);
    await updateSensorSettings(chef, sensorId, { keepEveryMinutes: 15, alertAfterMinutes: 10, silentAfterMinutes: 60 });
  });
  it("sonde muette selon son propre délai, notification ; trou de données montré, jamais comblé", async () => {
    const rep = await runHaccpAutomation(mins(111 + 61));
    expect(rep.silent).toBe(1);
    expect(await bell(A.userId, "sonde_muette")).toHaveLength(1);
    const gaps = await sensorDataGaps(A.ctx, est, mins(111 + 61));
    expect(gaps).toHaveLength(1);
    expect(gaps[0]!.gaps.at(-1)!.to).toBeNull();
    // Aucun relevé inventé pendant le trou.
    const rows = await listReadings(A.ctx, [est], { from: "2026-12-04", to: "2026-12-04" });
    expect(rows.every((r) => new Date(r.reading.readAt) <= mins(110))).toBe(true);
  });
  it("panne déclarée depuis un dépassement : liée, une seule fois", async () => {
    const [x] = await listExcursions(A.ctx, est, {}, mins(200));
    const last = (await listExcursions(A.ctx, est, {}, mins(200))).at(-1)!;
    const r1 = await excursionToMaintenance(A.ctx, last.x.id);
    expect(r1.created).toBe(true);
    expect((await excursionToMaintenance(A.ctx, last.x.id)).created).toBe(false);
    const [issue] = await db.select().from(schema.maintenanceIssues).where(eq(schema.maintenanceIssues.id, r1.issueId));
    expect(issue).toMatchObject({ equipmentId: frigo, severity: "bloquant" });
    await expect(excursionToMaintenance(B.ctx, x!.x.id)).rejects.toThrow(/introuvable/);
  });
});

describe("passerelles des fabricants", () => {
  let dt: string, ttn: string, shelly: string;
  it("Disruptive Technologies : appareil inconnu listé, puis rattaché ; mesures et pile enregistrées", async () => {
    dt = (await createGateway(A.ctx, { establishmentId: est, vendor: "disruptive", name: "DT cuisine" })).token;
    const ev = (type: string, data: object) => ({ event: { targetName: "projects/p/devices/cdev01", eventType: type, data, timestamp: mins(300).toISOString() }, metadata: { deviceId: "cdev01" } });
    expect(await ingestGatewayPayload(dt, "disruptive", ev("temperature", { temperature: { value: -20.4, updateTime: mins(300).toISOString() } }), mins(300))).toEqual({ status: "unknown_device" });
    const [g] = await listGateways(A.ctx, est);
    expect(g!.unknownDevices).toEqual([expect.objectContaining({ externalId: "cdev01", temperature: "-20.4" })]);
    expect(JSON.stringify(g)).not.toContain("tokenHash");
    await createSensor(A.ctx, { equipmentId: congel, name: "Sonde congélateur", gatewayId: g!.id, externalId: "cdev01" });
    expect((await listGateways(A.ctx, est))[0]!.unknownDevices).toEqual([]);
    expect(await ingestGatewayPayload(dt, "disruptive", ev("temperature", { temperature: { value: -20.4, updateTime: mins(301).toISOString() } }), mins(301))).toMatchObject({ status: "stored", conform: true });
    expect(await ingestGatewayPayload(dt, "disruptive", ev("batteryStatus", { batteryStatus: { percentage: 80 } }), mins(302))).toEqual({ status: "received" });
    expect(await ingestGatewayPayload(dt, "disruptive", ev("touch", { touch: {} }), mins(303))).toEqual({ status: "ignored" });
    const s = (await listSensors(A.ctx, est, mins(304))).find((x) => x.sensor.externalId === "cdev01")!;
    expect(s.sensor.batteryPct).toBe(80);
    expect(s.vendor).toBe("disruptive");
  });
  it("jeton : mauvais fabricant ou autre jeton refusés ; même appareil pas rattaché deux fois", async () => {
    await expect(ingestGatewayPayload(dt, "ttn", {}, mins(305))).rejects.toThrow(SensorAuthError);
    const [g] = await listGateways(A.ctx, est);
    await expect(createSensor(A.ctx, { equipmentId: frigo, name: "Doublon", gatewayId: g!.id, externalId: "cdev01" })).rejects.toThrow(/déjà rattaché/);
    await expect(createSensor(B.ctx, { equipmentId: frigo, name: "X", gatewayId: g!.id, externalId: "zz" })).rejects.toThrow(/introuvable/);
  });
  it("routes HTTP : The Things Stack en POST, Shelly en GET", async () => {
    ttn = (await createGateway(A.ctx, { establishmentId: est, vendor: "ttn", name: "LoRa" })).token;
    shelly = (await createGateway(A.ctx, { establishmentId: est, vendor: "shelly", name: "Shelly bar" })).token;
    const p = (vendor: string, token: string) => ({ params: Promise.resolve({ vendor, token }) });
    const post = await gatewayPost(new Request(`http://localhost/api/haccp/sondes/ttn/${ttn}`, { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ end_device_ids: { device_id: "em300-01" }, uplink_message: { decoded_payload: { temperature: 3.2, battery: 99 } } }) }), p("ttn", ttn));
    expect(post.status).toBe(202);
    expect(await post.json()).toEqual({ status: "unknown_device" });
    const get = await gatewayGet(new Request(`http://localhost/api/haccp/sondes/shelly/${shelly}?device=frigo-bar&tC=5.0`), p("shelly", shelly));
    expect(get.status).toBe(202);
    expect((await gatewayGet(new Request(`http://localhost/api/haccp/sondes/shelly/${shelly}?device=frigo-bar`), p("shelly", shelly))).status).toBe(400);
    expect((await gatewayGet(new Request("http://localhost/x"), p("shelly", "alts_faux_jeton_aaaaaaaaaaaaaaaaaaaa"))).status).toBe(401);
    expect((await gatewayGet(new Request("http://localhost/x"), p("ttn", ttn))).status).toBe(405);
    expect((await gatewayGet(new Request("http://localhost/x"), p("inconnu", ttn))).status).toBe(404);
  });
  it("seule la direction ou le chef crée une passerelle", async () => {
    await expect(createGateway(staff, { establishmentId: est, vendor: "ttn", name: "X" })).rejects.toThrow(PermissionDeniedError);
  });
});

describe("maintenance : signalement Flash", () => {
  let issueId: string;
  it("crée une panne sur l'équipement, puis rejoint la panne ouverte ; idempotent par Flash", async () => {
    const a = await reportMaintenanceFromFlash(staff, { establishmentId: est, equipmentId: four, text: "Le four ne chauffe plus côté gauche", flashRef: "flash1:four" });
    expect(a.created).toBe(true);
    issueId = a.issueId;
    expect(await reportMaintenanceFromFlash(staff, { establishmentId: est, equipmentId: four, text: "Toujours en panne", flashRef: "flash2:four" })).toEqual({ issueId, created: false });
    expect(await reportMaintenanceFromFlash(staff, { establishmentId: est, equipmentId: four, text: "Toujours en panne", flashRef: "flash2:four" })).toEqual({ issueId, created: false });
    const sig = await issueSignals(A.ctx, issueId);
    expect(sig.map((x) => x.createdIssue)).toEqual([true, false]);
    expect(await db.select().from(schema.maintenanceIssues).where(eq(schema.maintenanceIssues.equipmentId, four))).toHaveLength(1);
  });
  it("sans équipement : « Bâtiment et divers » créé une fois", async () => {
    const a = await reportMaintenanceFromFlash(staff, { establishmentId: est, text: "Fuite d'eau aux toilettes", flashRef: "flash3:wc" });
    const b = await reportMaintenanceFromFlash(staff, { establishmentId: est, equipmentId: null, text: "Porte d'entrée qui grince", flashRef: "flash4:porte" });
    expect(b.issueId).toBe(a.issueId);
    expect(await db.select().from(schema.equipment).where(and(eq(schema.equipment.establishmentId, est), eq(schema.equipment.name, GENERAL_EQUIPMENT_NAME)))).toHaveLength(1);
  });
  it("isolation et droits", async () => {
    await expect(reportMaintenanceFromFlash(B.ctx, { establishmentId: est, text: "xxx", flashRef: "b" })).rejects.toThrow();
    await expect(reportMaintenanceFromFlash({ ...staff, role: "viewer" }, { establishmentId: est, text: "xxx", flashRef: "v" })).rejects.toThrow(PermissionDeniedError);
  });
});

describe("maintenance : tableau financier", () => {
  it("budget, devis en attente, catégories, équipement trop cher, garantie", async () => {
    const now = new Date("2026-12-04T10:00:00Z");
    await expect(setMaintenanceBudget(chef, { establishmentId: est, year: 2026, amountHt: "1000" })).rejects.toThrow(PermissionDeniedError);
    await setMaintenanceBudget(A.ctx, { establishmentId: est, year: 2026, amountHt: "1 000,00" });
    await setMaintenanceBudget(A.ctx, { establishmentId: est, year: 2026, amountHt: "1200" });
    await saveEquipmentDetails(A.ctx, four, { purchasePriceHt: "2000", warrantyUntil: "2027-01-01" });
    for (const [d, c] of [["2026-02-10", "400"], ["2026-06-10", "500"], ["2026-11-10", "350"]] as const)
      await recordIntervention(A.ctx, { equipmentId: four, performedOn: d, kind: "curative", provider: "Cuisson Services", description: "Réparation", costHt: c }, now);
    const issue = (await reportIssue(A.ctx, { equipmentId: frigo, title: "Joint de porte", severity: "mineur" }, null)).id;
    await addQuote(A.ctx, { issueId: issue, repairer: "Froid Express", receivedOn: "2026-12-01", amountHt: "180" }, null, now);
    const r = await maintenanceCostReport(A.ctx, est, 2026, now);
    expect(r.budget).toMatchObject({ budgetHt: "1200.00", spentHt: "1250.00", over: true });
    expect(r.budgetFigure.status).toBe("forecast");
    expect(r.pending).toHaveLength(1);
    expect(r.report.byCategory[0]).toMatchObject({ code: "four" });
    expect(r.costly.map((e) => e.name)).toContain("Four mixte");
    expect(r.canSetBudget).toBe(true);
    // Budget d'une année sans budget : donnée manquante, jamais 0.
    const r25 = await maintenanceCostReport(A.ctx, est, 2025, now);
    expect(r25.budget).toBeNull();
    expect(r25.budgetFigure.value).toBeNull();
  });
});
