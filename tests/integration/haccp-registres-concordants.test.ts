import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import type { Period } from "@/lib/finance";
import { serviceDay } from "@/lib/haccp/service-time";
import { createUser } from "@/lib/services/core/auth";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { registerCompleteness } from "@/lib/services/haccp/haccp-completeness";
import { readDossier } from "@/lib/services/haccp/haccp-dossier-lecture";
import {
  checklistBlocks,
  cleaningBlocks,
  oilBlocks,
  productTempBlocks,
  receptionBlocks,
} from "@/lib/services/haccp/haccp-dossier-registres";
import { haccpHistory } from "@/lib/services/haccp/haccp-history";
import { recordOilCheck } from "@/lib/services/haccp/haccp-huiles";
import { saveChecklistTemplate, submitChecklist } from "@/lib/services/haccp/haccp-listes-controle";
import { createReceptionControl } from "@/lib/services/haccp/haccp-livraisons";
import { saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import { saveCleaningTask, saveZone } from "@/lib/services/haccp/haccp-nettoyage-plan";
import { recordCleaning } from "@/lib/services/haccp/haccp-nettoyage-releves";
import { finishProductTemperature, startProductTemperature } from "@/lib/services/haccp/haccp-trace-temperatures";
import { printKitchenLabel } from "@/lib/services/haccp/kitchen-labels";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement. Les mêmes saisies, lues au journal et dans le dossier du contrôleur.
const HOUR = 3_600_000;
const NOW = new Date();
const day = (d: Date) => serviceDay(d);
const period: Period = { from: day(new Date(NOW.getTime() - 4 * 24 * HOUR)), to: day(NOW) };
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const late = () => ({ at: new Date(NOW.getTime() - 2 * HOUR).toISOString(), clientRef: randomUUID() });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Concordance");
  const co = await createCompany(A.ctx, { legalName: "Concordance SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Fictif" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("C01-363 : une étiquette saisie après coup n'a pas d'heure inventée au journal", () => {
  it("traçabilité et plat témoin d'il y a deux jours : le jour seul", async () => {
    const before = new Date(NOW.getTime() - 48 * HOUR).toISOString().slice(0, 10);
    const label = { establishmentId: est, day: before, format: "62x29" as const, noAllergen: true };
    await printKitchenLabel(A.ctx, { ...label, kind: "production", productLabel: "Béchamel", days: 3 });
    await printKitchenLabel(A.ctx, { ...label, kind: "temoin", productLabel: "Hachis" });
    await printKitchenLabel(A.ctx, {
      ...label,
      day: undefined,
      kind: "production",
      productLabel: "Velouté",
      days: 3,
    });
    const trace = await haccpHistory(A.ctx, [est], "tracabilite", period);
    expect(trace.find((r) => r.item.startsWith("Béchamel"))!.hasTime).toBe(false);
    expect(trace.find((r) => r.item.startsWith("Velouté"))!.hasTime).toBe(true);
    const [witness] = await haccpHistory(A.ctx, [est], "decongelation", period, "hachis");
    expect(witness!.hasTime).toBe(false);
  });
});

describe("C01-364 : un contrôle reçu en retard le dit au journal et au dossier", () => {
  it("nettoyage, liste de contrôle et huile envoyés deux heures après", async () => {
    const zone = await saveZone(A.ctx, null, { establishmentId: est, name: "Cuisine" });
    const task = await saveCleaningTask(A.ctx, null, { zoneId: zone.id, name: "Piano", frequency: "jour" });
    const now = await saveCleaningTask(A.ctx, null, { zoneId: zone.id, name: "Sols", frequency: "jour" });
    await recordCleaning(A.ctx, { establishmentId: est, taskIds: [task.id], offline: late() });
    await recordCleaning(A.ctx, { establishmentId: est, taskIds: [now.id] });
    const list = await saveChecklistTemplate(A.ctx, null, { establishmentId: est, name: "Ouverture", items: ["Gaz"] });
    await submitChecklist(A.ctx, { templateId: list.id, answers: [{ answer: "oui" }], offline: late() });
    const fryer = await saveEquipment(A.ctx, null, {
      establishmentId: est,
      name: "Friteuse 1",
      kind: "friteuse",
      tempTracked: false,
    });
    await recordOilCheck(A.ctx, {
      establishmentId: est,
      equipmentId: fryer.id,
      kind: "controle",
      temperature: "170",
      offline: late(),
    });
    const said = /^saisi en retard : reçu le .* \(2 h 00 après l'heure indiquée\)$/;
    const cleaning = await haccpHistory(A.ctx, [est], "nettoyage", period);
    expect(cleaning.find((r) => r.item.endsWith("Piano"))!.late).toMatch(said);
    expect(cleaning.find((r) => r.item.endsWith("Sols"))!.late).toBeNull();
    expect((await haccpHistory(A.ctx, [est], "checklists", period))[0]!.late).toMatch(said);
    expect((await haccpHistory(A.ctx, [est], "huiles", period))[0]!.late).toMatch(said);
    const rows = await dossier();
    for (const blocks of [cleaningBlocks(rows), checklistBlocks(rows), oilBlocks(rows)])
      expect(JSON.stringify(blocks).match(/SAISI EN RETARD/g)).toHaveLength(1);
    // Demain, la journée est jugée : la synthèse compte les deux saisies en retard. Les postes sont nés hier.
    await db.execute(sql`update cleaning_tasks set created_at = now() - interval '2 days' where id = ${task.id}`);
    await db.execute(sql`update checklist_templates set created_at = now() - interval '2 days' where id = ${list.id}`);
    const tomorrow = new Date(NOW.getTime() + 24 * HOUR);
    const c = await registerCompleteness(A.ctx, est, { from: period.from, to: day(tomorrow) }, tomorrow);
    expect([c.cleaning.late, c.checklists.late, c.temperatures.late]).toEqual([1, 1, 0]);
  });
});

describe("C01-365 : le journal garde ce qui a été mesuré", () => {
  it("livraison : camion, température et date limite de chaque produit ; la recherche ne les confond pas avec un lot", async () => {
    const dlc = day(new Date(NOW.getTime() + 5 * 24 * HOUR));
    await createReceptionControl(A.ctx, {
      establishmentId: est,
      supplierName: "Marée Fictive",
      decision: "accepte",
      vehicleClean: true,
      declaredConform: true,
      truckTemperature: "2",
      goods: [],
      temperatures: {},
      lines: [{ label: "Lait fictif", category: "laitier", temperature: "3.1", dlc, lotNumber: "L77" }],
    } as Parameters<typeof createReceptionControl>[1]);
    const [r] = await haccpHistory(A.ctx, [est], "receptions", period);
    const fr = dlc.split("-").reverse().join("/");
    expect(r!.shownDetail!.replace(/\s/g, " ")).toBe(`camion 2 °C · Lait fictif 3,1 °C, DLC ${fr}, lot L77`);
    expect(JSON.stringify(receptionBlocks(await dossier()))).toContain(fr);
    expect(await haccpHistory(A.ctx, [est], "receptions", period, "3,1")).toEqual([]);
    expect(await haccpHistory(A.ctx, [est], "receptions", period, "L77")).toHaveLength(1);
  });

  it("remise en température : la durée est écrite", async () => {
    const s = await startProductTemperature(A.ctx, {
      establishmentId: est,
      kind: "remise_en_temperature",
      productLabel: "Gratin",
      temperature: "4",
    });
    await finishProductTemperature(A.ctx, { id: s.id, temperature: "68" }, new Date(s.startAt.getTime() + 45 * 60_000));
    const [r] = await haccpHistory(A.ctx, [est], "produit", period);
    expect(r!.value).toMatch(/68.°C en 45 min$/);
  });

  it("C01-367 : une heure et vingt secondes, jugée trop longue, s'écrit 61 min partout, avec qui l'a finie", async () => {
    const s = await startProductTemperature(A.ctx, {
      establishmentId: est,
      kind: "remise_en_temperature",
      productLabel: "Curry",
      temperature: "4",
    });
    const end = new Date(s.startAt.getTime() + 60 * 60_000 + 20_000);
    await expect(finishProductTemperature(A.ctx, { id: s.id, temperature: "70" }, end)).rejects.toThrow(
      /indiquez l'action corrective/,
    );
    const action = "Produit jeté, plat refait";
    await finishProductTemperature(A.ctx, { id: s.id, temperature: "70", correctiveAction: action }, end);
    const [r] = await haccpHistory(A.ctx, [est], "produit", period, "curry");
    expect(r).toMatchObject({ conform: false });
    expect(r!.value).toMatch(/en 61 min$/);
    expect(JSON.stringify(productTempBlocks(await dossier()))).toContain("(61 min)");
  });
});

const dossier = async () => readDossier(A.ctx, est, period, new Date(), db, 1000);

describe("alerte d'un contrôle fait sans réseau", () => {
  it("huile et liste de contrôle non conformes : l'alerte dit quand le contrôle a été fait (C16-325)", async () => {
    const userId = await createUser({
      email: "commis@test.local",
      displayName: "Commis",
      password: "MotDePasseTest-123",
    });
    await db.insert(schema.memberships).values({ userId, organizationId: A.org.id, role: "staff" });
    const commis = { ...A.ctx, userId, role: "staff" as const };
    const equipment = { establishmentId: est, name: "Friteuse 2", kind: "friteuse" as const, tempTracked: false };
    const fryer = await saveEquipment(A.ctx, null, equipment);
    const oil = { establishmentId: est, equipmentId: fryer.id, kind: "controle" as const, polarPct: "30" };
    await recordOilCheck(commis, { ...oil, correctiveAction: "Huile changée", offline: late() });
    const list = await saveChecklistTemplate(A.ctx, null, { establishmentId: est, name: "Fermeture", items: ["Gaz"] });
    const no = [{ answer: "non" as const, comment: "Robinet refermé" }];
    await submitChecklist(commis, { templateId: list.id, answers: no, offline: late() });
    const N = schema.notifications;
    const rows = await db.select({ kind: N.kind, body: N.body }).from(N).where(eq(N.userId, A.userId));
    const body = (kind: string) => rows.find((r) => r.kind === kind)?.body;
    expect(body("huile_non_conforme")).toMatch(/^Mesuré le .*, reçu le .*\. Action indiquée : Huile changée/);
    expect(body("liste_controle_non_conforme")).toMatch(/^Contrôlé le .*, reçu le .*\. Action indiquée : /);
  });
});
