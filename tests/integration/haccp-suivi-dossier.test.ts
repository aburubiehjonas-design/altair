/** Le Suivi par jour, la visite blanche, la vue de groupe et le dossier jugent les mêmes jours avec les mêmes règles (audit 360°, tour 13). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import { registerCompleteness } from "@/lib/services/haccp/haccp-completeness";
import { openDaysOf, openOnDay } from "@/lib/services/haccp/haccp-jours-ouverts";
import { haccpDailyGrid } from "@/lib/services/haccp/haccp-daily";
import { haccpGroupBoard } from "@/lib/services/haccp/haccp-group";
import { fryerChecks, recordOilCheck } from "@/lib/services/haccp/haccp-huiles";
import { recordCleaning } from "@/lib/services/haccp/haccp-nettoyage-releves";
import { saveCleaningTask, saveZone } from "@/lib/services/haccp/haccp-nettoyage-plan";
import { saveChecklistTemplate } from "@/lib/services/haccp/haccp-listes-controle";
import { completenessBlocks } from "@/lib/services/haccp/haccp-dossier-synthese";
import { haccpVisiteBlanche } from "@/lib/services/haccp/haccp-visite-blanche";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, plans: string, ancien: string;
const at = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+01:00`);
const now = at("2026-12-17", "10:00");
const shift = (date: string, startTime: string, endTime: string) =>
  db.insert(schema.shifts).values({
    organizationId: A.ctx.organizationId,
    establishmentId: est,
    date,
    team: "cuisine",
    position: "Cuisine",
    startTime,
    endTime,
    createdBy: A.userId,
  } as never);
const cellOf = async (module: string, day: string, when = now) =>
  (await haccpDailyGrid(A.ctx, est, { days: 1, endDay: day, now: when })).rows.find((r) => r.module === module)!
    .cells[0]!;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("SuiviDossier");
  const co = await createCompany(A.ctx, { legalName: "Suivi SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot du suivi" })).id;
  const frigo = { establishmentId: est, readingsPerDay: 2, kind: "refrigerateur" as const, tempMin: "0", tempMax: "4" };
  await saveEquipment(A.ctx, null, { ...frigo, name: "Frigo" });
  ancien = (await saveEquipment(A.ctx, null, { ...frigo, name: "Ancien frigo" })).id;
  const zone = await saveZone(A.ctx, null, { establishmentId: est, name: "Cuisine" });
  plans = (await saveCleaningTask(A.ctx, null, { zoneId: zone.id, name: "Plans", frequency: "service" })).id;
  await db.execute(sql`update equipment set created_at = '2026-12-14T09:00:00Z'`);
  await db.execute(sql`update equipment set archived_at = '2026-12-16T09:00:00Z' where id = ${ancien}`);
  await db.execute(sql`update cleaning_tasks set created_at = '2026-12-01T09:00:00Z'`);
  for (const d of ["2026-12-14", "2026-12-15", "2026-12-17"]) await shift(d, "10:00", "23:00");
  await shift("2026-12-16", "09:00", "15:00");
});
afterAll(async () => {
  await pool.end();
});

describe("Suivi par jour et dossier", () => {
  it("C01-111 : midi nettoyé, soir oublié : le Suivi ne dit plus « complet »", async () => {
    await recordCleaning(A.ctx, { establishmentId: est, taskIds: [plans] }, db, {}, at("2026-12-15", "15:00"));
    await recordCleaning(A.ctx, { establishmentId: est, taskIds: [plans] }, db, {}, at("2026-12-16", "15:00"));
    expect(await cellOf("nettoyage", "2026-12-15")).toEqual({ done: 0, expected: 1 });
    expect(await cellOf("nettoyage", "2026-12-16")).toEqual({ done: 1, expected: 1 }); // pas de service du soir
    await recordCleaning(A.ctx, { establishmentId: est, taskIds: [plans] }, db, {}, at("2026-12-17", "15:00"));
    expect(await cellOf("nettoyage", "2026-12-17", at("2026-12-17", "16:00"))).toEqual({ done: 1, expected: 1 });
    expect(await cellOf("nettoyage", "2026-12-17", at("2026-12-17", "22:00"))).toEqual({ done: 0, expected: 1 });
  });

  it("C01-112 : un frigo retiré garde ses oublis ; il compte du lendemain de son ajout à la veille de son retrait", async () => {
    for (const [d, expected] of [
      ["2026-12-14", 0],
      ["2026-12-15", 4],
      ["2026-12-16", 2],
    ] as const) {
      expect(await cellOf("temperatures", d)).toEqual({ done: 0, expected });
      const c = await registerCompleteness(A.ctx, est, { from: d, to: d }, now);
      expect(c.temperatures.expected).toBe(expected);
    }
  });

  it("C01-336 : une liste de contrôle oubliée se lit dans le dossier comme dans le Suivi", async () => {
    const { id } = await saveChecklistTemplate(A.ctx, null, {
      establishmentId: est,
      name: "Fermeture",
      items: ["Gaz coupé"],
    });
    await db.execute(sql`update checklist_templates set created_at = '2026-12-14T09:00:00Z' where id = ${id}`);
    await db.insert(schema.checklistRuns).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      templateId: id,
      templateName: "Fermeture",
      answers: [{ label: "Gaz coupé", answer: "oui", comment: null }],
      yesCount: 1,
      noCount: 0,
      naCount: 0,
      doneAt: at("2026-12-16", "00:30"), // journée du 15
      createdAt: at("2026-12-16", "00:30"),
      recordedBy: A.userId,
    } as never);
    const c = await registerCompleteness(A.ctx, est, { from: "2026-12-14", to: "2026-12-16" }, now);
    expect(c.checklists).toEqual({ expected: 2, done: 1, late: 0, missing: 1 });
    expect(c.incompleteDays.find((d) => d.day === "2026-12-16")!.details).toContain("liste « Fermeture »");
    expect(await cellOf("checklists", "2026-12-15")).toEqual({ done: 1, expected: 1 });
    expect(await cellOf("checklists", "2026-12-16")).toEqual({ done: 0, expected: 1 });
    const seule = {
      ...c,
      incompleteDays: [{ ...c.incompleteDays[0]!, temperatures: 0, cleaning: 0, corrective: null }],
    };
    expect(JSON.stringify(completenessBlocks({ comp: seule } as never))).not.toContain("AUCUNE ACTION CORRECTIVE");
  });

  it("les jours ouverts lus en une fois sont ceux de la lecture jour par jour", async () => {
    await db
      .insert(schema.haccpDaySettings)
      .values({ organizationId: A.ctx.organizationId, establishmentId: est, openOn: "2026-12-19" } as never);
    const days = Array.from({ length: 21 }, (_, i) => `2026-12-${String(i + 7).padStart(2, "0")}`);
    const all = await openDaysOf(db, [est], days);
    const one = [];
    for (const d of days) if (await openOnDay(db, est, d)) one.push(`${est}|${d}`);
    expect([...all].sort()).toEqual(one);
    expect(all.has(`${est}|2026-12-18`)).toBe(false); // semaine planifiée, rien ce jour-là
    expect(all.has(`${est}|2026-12-19`)).toBe(true); // « On est ouvert »
    expect(all.has(`${est}|2026-12-22`)).toBe(true); // planning pas encore fait
  });
});

describe("Visite blanche et vue de groupe", () => {
  it("C01-114 : une friteuse jamais contrôlée n'est plus cachée par une autre", async () => {
    const fr = async (name: string) =>
      (await saveEquipment(A.ctx, null, { establishmentId: est, name, kind: "friteuse", tempTracked: false })).id;
    const one = await fr("Friteuse 1");
    await fr("Friteuse 2");
    await recordOilCheck(A.ctx, { establishmentId: est, equipmentId: one, kind: "controle", polarPct: "12" }, db, now);
    expect((await fryerChecks(A.ctx, est)).map((f) => !!f.last)).toEqual([true, false]);
    const gap = (await haccpVisiteBlanche(A.ctx, est, now)).gaps.find((g) => g.id === "cuisson-huiles");
    expect(gap).toMatchObject({ severity: "majeur" });
    expect(gap!.title).toContain("Friteuse 2");
  });

  it("C01-116 : un établissement fermé aujourd'hui n'est pas « à surveiller » pour ses relevés", async () => {
    const site = async (d: string) => (await haccpGroupBoard(A.ctx, at(d, "12:00")))[0]!;
    expect(await site("2026-12-17")).toMatchObject({ openToday: true, level: "orange" });
    expect(await site("2026-12-18")).toMatchObject({ openToday: false, level: "vert" });
  });

  it("C01-353 : la hotte de la semaine jamais refaite est nommée dans la visite blanche", async () => {
    const zone = await saveZone(A.ctx, null, { establishmentId: est, name: "Hottes" });
    const hotte = (await saveCleaningTask(A.ctx, null, { zoneId: zone.id, name: "Hotte", frequency: "semaine" })).id;
    await db.execute(sql`update cleaning_tasks set created_at = '2026-12-01T09:00:00Z' where id = ${hotte}`);
    const point = async () => {
      const r = await haccpVisiteBlanche(A.ctx, est, now);
      return [...r.gaps, ...r.ok].find((g) => g.id === "nettoyage-periodique")?.title;
    };
    expect(await point()).toBe("Nettoyage de la semaine ou du mois oublié : Hotte");
    await recordCleaning(A.ctx, { establishmentId: est, taskIds: [hotte] }, db, {}, at("2026-12-17", "09:00"));
    expect(await point()).toBe("Nettoyages de la semaine et du mois à jour");
  });
});
