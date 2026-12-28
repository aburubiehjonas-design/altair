import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { saveEquipment, setEquipmentArchived } from "@/lib/services/haccp/haccp-materiel";
import { registerCompleteness } from "@/lib/services/haccp/haccp-completeness";
import { openDaysOf } from "@/lib/services/haccp/haccp-jours-ouverts";
import { runHaccpAutomation } from "@/lib/services/haccp/haccp-corrective-auto";
import { haccpDailyGrid } from "@/lib/services/haccp/haccp-daily";
import { archiveCleaning, saveCleaningTask, saveZone } from "@/lib/services/haccp/haccp-nettoyage-plan";
import { makeTenant, resetTestDatabase } from "./helpers";

/** C01-201 : changer un réglage ne rejuge pas les jours d'avant, ni dans le dossier ni dans le suivi. Données fictives. */
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, zone: string;
const E = schema.equipment,
  T = schema.cleaningTasks;
const now = new Date("2026-12-17T09:00:00Z");
/** Un changement fait par l'écran, daté dans le passé : la ligne écrite au journal est recopiée à la date voulue. */
async function change(entityId: string, at: string, before: object, after: object, action: string) {
  await db.insert(schema.auditLog).values({
    organizationId: A.ctx.organizationId,
    userId: A.ctx.userId,
    action,
    entityType: action.split(".")[0]!,
    entityId,
    before,
    after,
    createdAt: new Date(at),
  } as never);
}
const frigo = (over: object = {}) => ({
  establishmentId: est,
  name: "Frigo",
  kind: "refrigerateur" as const,
  tempMin: "0",
  tempMax: "4",
  readingsPerDay: 1,
  ...over,
});
const attendus = async (day: string) => {
  const c = await registerCompleteness(A.ctx, est, { from: day, to: day }, now);
  const g = await haccpDailyGrid(A.ctx, est, { days: 1, endDay: day, now });
  const cell = (m: string) => g.rows.find((r) => r.module === m)!.cells[0]!.expected;
  // Le suivi et le dossier disent toujours la même chose.
  expect([cell("temperatures"), cell("nettoyage")], day).toEqual([c.temperatures.expected, c.cleaning.expected]);
  return [c.temperatures.expected, c.cleaning.expected];
};
beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Réglages passés");
  const co = await createCompany(A.ctx, { legalName: "Réglages SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot" })).id;
  zone = (await saveZone(A.ctx, null, { establishmentId: est, name: "Cuisine" })).id;
  await db.execute(sql`update cleaning_zones set created_at = '2026-12-01T09:00:00Z'`);
});
afterAll(async () => {
  await pool.end();
});
const vide = async () => {
  await db.delete(E).where(eq(E.establishmentId, est));
  await db.delete(T).where(eq(T.zoneId, zone));
};
const depuis = async (t: typeof E | typeof T, id: string) =>
  (
    await db
      .update(t)
      .set({ createdAt: new Date("2026-12-01T09:00:00Z") } as never)
      .where(eq(t.id, id))
      .returning()
  )[0]!;

describe("réglages d'un jour passé", () => {
  it("1 puis 2 relevés par jour : les jours d'avant n'en attendent toujours qu'un", async () => {
    await vide();
    const f = await saveEquipment(A.ctx, null, frigo({ readingsPerDay: 2 }));
    const row = await depuis(E, f.id);
    await change(f.id, "2026-12-14T10:00:00Z", { ...row, readingsPerDay: 1 }, row, "equipment.update");
    expect((await attendus("2026-12-13"))[0]).toBe(1);
    expect((await attendus("2026-12-14"))[0]).toBe(1); // jour du changement : le moins exigeant
    expect((await attendus("2026-12-15"))[0]).toBe(2);
  });

  it("un frigo qu'on cesse de suivre garde ses oublis ; à l'arrêt puis réactivé, rien n'est attendu entre les deux", async () => {
    await vide();
    const f = await saveEquipment(A.ctx, null, frigo({ tempTracked: false }));
    const row = await depuis(E, f.id);
    await change(f.id, "2026-12-14T10:00:00Z", { ...row, tempTracked: true }, row, "equipment.update");
    expect((await attendus("2026-12-13"))[0]).toBe(1);
    expect((await attendus("2026-12-14"))[0]).toBe(0);
    expect((await attendus("2026-12-15"))[0]).toBe(0);

    await vide();
    const g = await saveEquipment(A.ctx, null, frigo());
    const on = await depuis(E, g.id);
    const off = { ...on, archivedAt: "2026-12-08T10:00:00.000Z" };
    await change(g.id, "2026-12-08T10:00:00Z", on, off, "equipment.archive");
    await change(g.id, "2026-12-12T10:00:00Z", off, on, "equipment.restore");
    const vus = [];
    for (const d of ["07", "08", "10", "12", "13"]) vus.push((await attendus(`2026-12-${d}`))[0]);
    expect(vus).toEqual([1, 0, 0, 0, 1]);
  });

  it("nettoyage passé de la semaine au jour, et zone fermée un temps", async () => {
    await vide();
    const t = await saveCleaningTask(A.ctx, null, { zoneId: zone, name: "Hotte", frequency: "jour" });
    const row = await depuis(T, t.id);
    await change(t.id, "2026-12-14T10:00:00Z", { ...row, frequency: "semaine" }, row, "cleaning_task.update");
    expect((await attendus("2026-12-13"))[1]).toBe(0);
    expect((await attendus("2026-12-15"))[1]).toBe(1);
    const [z] = await db.select().from(schema.cleaningZones).where(eq(schema.cleaningZones.id, zone));
    const off = { ...z, archivedAt: "2026-12-15T08:00:00.000Z" };
    await change(zone, "2026-12-15T08:00:00Z", z!, off, "cleaning_zone.archive");
    await change(zone, "2026-12-15T18:00:00Z", off, z!, "cleaning_zone.restore");
    expect((await attendus("2026-12-15"))[1]).toBe(0);
    expect((await attendus("2026-12-16"))[1]).toBe(1);
  });

  it("C01-401 : un poste supprimé n'est plus attendu le jour de son retrait", async () => {
    await vide();
    const t = await saveCleaningTask(A.ctx, null, { zoneId: zone, name: "Four", frequency: "jour" });
    const row = await depuis(T, t.id);
    await db
      .update(T)
      .set({ archivedAt: new Date("2026-12-10T10:00:00Z") })
      .where(eq(T.id, t.id));
    // « Supprimer » n'écrit que la fiche d'avant au journal.
    await change(t.id, "2026-12-10T10:00:00Z", row, null as never, "cleaning_task.archive");
    const vus = [];
    for (const d of ["09", "10", "11"]) vus.push((await attendus(`2026-12-${d}`))[1]);
    expect(vus).toEqual([1, 0, 0]);
  });

  it("C01-202 : le jour de fermeture change : les semaines d'avant gardent l'ancien, le premier réglage vaut pour le passé", async () => {
    const S = schema.haccpDaySettings;
    const ouverts = async () =>
      [...(await openDaysOf(db, [est], ["2026-12-07", "2026-12-08", "2026-12-14", "2026-12-15"]))]
        .map((x) => x.split("|")[1])
        .sort();
    // Lundi = 0, mardi = 1. Le 7 et le 14 sont des lundis.
    await db.insert(S).values({ organizationId: A.ctx.organizationId, establishmentId: est, closedWeekdays: [1] });
    await change(est, "2026-12-01T10:00:00Z", { closedWeekdays: null }, {}, "haccp_day_settings.closed_days");
    expect(await ouverts()).toEqual(["2026-12-07", "2026-12-14"]);
    await change(est, "2026-12-10T10:00:00Z", { closedWeekdays: [0] }, {}, "haccp_day_settings.closed_days");
    expect(await ouverts()).toEqual(["2026-12-08", "2026-12-14"]);
    // Essai annulé dans la même journée : seul l'état du matin compte.
    await change(est, "2026-12-10T10:05:00Z", { closedWeekdays: [2] }, {}, "haccp_day_settings.closed_days");
    expect(await ouverts()).toEqual(["2026-12-08", "2026-12-14"]);
    await db.delete(S).where(eq(S.establishmentId, est));
  });

  it("changement fait ce matin par l'écran : la veille n'ouvre pas d'écart à tort", async () => {
    await vide();
    const f = await saveEquipment(A.ctx, null, frigo());
    const t = await saveCleaningTask(A.ctx, null, { zoneId: zone, name: "Sols", frequency: "semaine" });
    const arret = await saveEquipment(A.ctx, null, frigo({ name: "Vitrine" }));
    await depuis(E, f.id);
    await depuis(T, t.id);
    await depuis(E, arret.id);
    await db
      .update(E)
      .set({ archivedAt: new Date(Date.now() - 5 * 86_400_000) })
      .where(eq(E.id, arret.id));
    const hier = new Date(Date.now() - 86_400_000);
    await db.insert(schema.temperatureReadings).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      equipmentId: f.id,
      temperature: "3",
      tempMin: "0",
      tempMax: "4",
      conform: true,
      readAt: hier,
      recordedBy: A.ctx.userId,
    } as never);
    await saveEquipment(A.ctx, f.id, frigo({ readingsPerDay: 2 }));
    await setEquipmentArchived(A.ctx, arret.id, false);
    await saveCleaningTask(A.ctx, t.id, { zoneId: zone, name: "Sols", frequency: "jour" });
    await archiveCleaning(A.ctx, "zone", zone, true);
    await archiveCleaning(A.ctx, "zone", zone, false);
    await runHaccpAutomation(new Date());
    const CA = schema.haccpCorrectiveActions;
    expect(
      await db
        .select({ title: CA.title, detail: CA.detail })
        .from(CA)
        .where(and(eq(CA.establishmentId, est))),
    ).toEqual([]);
  });
});
