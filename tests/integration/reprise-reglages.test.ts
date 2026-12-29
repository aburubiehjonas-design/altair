import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, asc, eq, inArray } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { reprendreReglages, sourcesReprise } from "@/lib/services/account/reprise-reglages";
import { homeSetup } from "@/lib/services/steering/home-setup";
import { archiveCleaning, cleaningPlan, saveCleaningTask, saveZone } from "@/lib/services/haccp/haccp-nettoyage-plan";
import { listChecklistTemplates, saveChecklistTemplate } from "@/lib/services/haccp/haccp-listes-controle";
import { listCoolingMethods, saveCoolingMethod } from "@/lib/services/haccp/haccp-cooling";
import { saveClosedWeekdays, saveHaccpDaySettings } from "@/lib/services/haccp/haccp-now";
import { saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import { saveShiftTemplate } from "@/lib/services/team/planning-rapide";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Nouveau restaurant réglé comme un autre du compte (C07-227). Données fictives. */
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let co: string, bistrot: string, voisin: string;
const PACKS = ["haccp", "rh"] as const;
const TOUT = ["nettoyage", "listes", "heures", "refroidissement", "horaires"];
const place = async (name: string) => (await createEstablishment(A.ctx, { companyId: co, name })).id;
const jour = async (id: string) =>
  (await db.select().from(schema.haccpDaySettings).where(eq(schema.haccpDaySettings.establishmentId, id)))[0];

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Reprise");
  B = await makeTenant("Voisin");
  co = (await createCompany(A.ctx, { legalName: "Reprise SAS" })).id;
  bistrot = await place("Le Bistrot");
  const coB = await createCompany(B.ctx, { legalName: "Voisin SAS" });
  voisin = (await createEstablishment(B.ctx, { companyId: coB.id, name: "Ailleurs" })).id;
  await saveZone(B.ctx, null, { establishmentId: voisin, name: "Zone du voisin" });

  const cuisine = await saveZone(A.ctx, null, { establishmentId: bistrot, name: "Cuisine" });
  const bar = await saveZone(A.ctx, null, { establishmentId: bistrot, name: "Bar" });
  await saveCleaningTask(A.ctx, null, {
    zoneId: cuisine.id,
    name: "Hotte",
    frequency: "semaine",
    method: "Dégraissant",
  });
  await saveCleaningTask(A.ctx, null, { zoneId: cuisine.id, name: "Four", frequency: "jour", dueBy: "15:30" });
  await saveCleaningTask(A.ctx, null, { zoneId: bar.id, name: "Tireuse", frequency: "jour" });
  const old = await saveCleaningTask(A.ctx, null, { zoneId: bar.id, name: "Ancien poste", frequency: "jour" });
  await archiveCleaning(A.ctx, "task", old.id, true);
  await saveChecklistTemplate(A.ctx, null, {
    establishmentId: bistrot,
    name: "Fermeture",
    items: ["Gaz coupé", "Alarme mise"],
    dueBy: "23:30",
    moment: "fermeture",
    team: "Cuisine",
    photoItems: [1],
  });
  await saveHaccpDaySettings(A.ctx, {
    establishmentId: bistrot,
    readingTimes: ["10:30", "18:00"],
    alertAfterMinutes: 45,
    defaultDueBy: "16:00",
  });
  await saveClosedWeekdays(A.ctx, bistrot, [0]);
  const cellule = await saveEquipment(A.ctx, null, {
    establishmentId: bistrot,
    name: "Cellule",
    kind: "cellule",
    tempMin: "-5",
    tempMax: "10",
    readingsPerDay: 1,
  });
  await saveCoolingMethod(A.ctx, {
    establishmentId: bistrot,
    name: "Cellule cuisine",
    method: "cellule",
    equipmentId: cellule.id,
    maxQuantityKg: "4,5",
    maxMinutes: 90,
  });
  await saveShiftTemplate(A.ctx, null, {
    establishmentId: bistrot,
    name: "Coupure",
    startTime: "10:00",
    endTime: "15:00",
    resumeStart: "18:30",
    resumeEnd: "23:00",
    breakMinutes: 30,
    meals: 2,
  });
});
afterAll(async () => {
  await pool.end();
});

describe("reprendre les réglages d'un autre restaurant", () => {
  it("tout est repris à l'identique, sauf ce qui tient au lieu", async () => {
    const neuf = await place("La Terrasse");
    const [source, ...autres] = await sourcesReprise(A.ctx, neuf, PACKS);
    expect(autres).toEqual([]);
    expect(source!.parties.map((p) => [p.code, p.detail])).toEqual([
      ["nettoyage", "2 zones, 3 postes"],
      ["listes", "1 liste"],
      ["heures", "10:30, 18:00"],
      ["refroidissement", "1 méthode"],
      ["horaires", "1 horaire"],
    ]);
    expect((await homeSetup(A.ctx, PACKS, db, neuf))!.reprise).toBe(true);
    await reprendreReglages(A.ctx, { from: bistrot, to: neuf, parties: TOUT }, PACKS);
    const plan = async (id: string) =>
      (await cleaningPlan(A.ctx, id)).map((z) => [
        z.zone.name,
        z.tasks.map((t) => [t.name, t.frequency, t.method, t.dueBy]),
      ]);
    expect(await plan(neuf)).toEqual(await plan(bistrot));
    const [liste] = await listChecklistTemplates(A.ctx, neuf);
    expect(liste!.template).toMatchObject({
      name: "Fermeture",
      items: ["Gaz coupé", "Alarme mise"],
      dueBy: "23:30",
      moment: "fermeture",
      team: "Cuisine",
      photoItems: [1],
    });
    // Jour de fermeture et cellule : ceux de l'autre restaurant.
    expect(await jour(neuf)).toMatchObject({
      readingTimes: ["10:30", "18:00"],
      alertAfterMinutes: 45,
      defaultDueBy: "16:00",
      closedWeekdays: null,
    });
    const [m] = await listCoolingMethods(A.ctx, neuf);
    expect(m!.method).toMatchObject({
      name: "Cellule cuisine",
      equipmentId: null,
      maxQuantityKg: "4.50",
      maxMinutes: 90,
    });
    const shifts = await db
      .select()
      .from(schema.shiftTemplates)
      .where(inArray(schema.shiftTemplates.establishmentId, [bistrot, neuf]))
      .orderBy(asc(schema.shiftTemplates.createdAt));
    const { id: _a, establishmentId: _b, createdAt: _c, ...avant } = shifts[0]!;
    expect(shifts).toHaveLength(2);
    expect(shifts[1]).toMatchObject({ ...avant, establishmentId: neuf });
    // Tout est réglé : la proposition disparaît, une seconde demande ne double rien.
    expect(await sourcesReprise(A.ctx, neuf, PACKS)).toEqual([]);
    await expect(reprendreReglages(A.ctx, { from: bistrot, to: neuf, parties: TOUT }, PACKS)).rejects.toThrow(
      /existent déjà/,
    );
    const [trace] = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.action, "establishment.settings_copy"), eq(schema.auditLog.entityId, neuf)));
    expect(trace!.after).toMatchObject({ from: "Le Bistrot" });
  });

  it("ce qui existe déjà n'est jamais changé, seules les parties cochées sont reprises", async () => {
    const neuf = await place("Le Quai");
    await saveZone(A.ctx, null, { establishmentId: neuf, name: "Pont" });
    const r = await reprendreReglages(A.ctx, { from: bistrot, to: neuf, parties: ["nettoyage", "listes"] }, PACKS);
    expect(r.reprises).toEqual(["Listes d'ouverture et de fermeture"]);
    expect((await cleaningPlan(A.ctx, neuf)).map((z) => z.zone.name)).toEqual(["Pont"]);
    expect(await jour(neuf)).toBeUndefined();
  });

  it("deux envois au même instant : une seule reprise", async () => {
    const neuf = await place("Le Double");
    const rs = await Promise.allSettled(
      [1, 2, 3].map(() => reprendreReglages(A.ctx, { from: bistrot, to: neuf, parties: ["nettoyage"] }, PACKS)),
    );
    expect(rs.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await cleaningPlan(A.ctx, neuf)).toHaveLength(2);
  });

  it("module masqué, droit manquant, restaurant d'un autre compte : rien", async () => {
    const neuf = await place("Le Phare");
    expect((await sourcesReprise(A.ctx, neuf, ["achats"])).length).toBe(0);
    expect((await sourcesReprise(A.ctx, neuf, ["rh"]))[0]!.parties.map((p) => p.code)).toEqual(["horaires"]);
    await expect(reprendreReglages(A.ctx, { from: voisin, to: neuf, parties: TOUT }, PACKS)).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    await expect(reprendreReglages(B.ctx, { from: bistrot, to: voisin, parties: TOUT }, PACKS)).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    await expect(
      reprendreReglages({ ...A.ctx, establishmentIds: [neuf] }, { from: bistrot, to: neuf, parties: TOUT }, PACKS),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(sourcesReprise({ ...A.ctx, role: "employee" } as never, neuf, PACKS)).rejects.toThrow();
  });
});
