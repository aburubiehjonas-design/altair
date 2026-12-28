import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import {
  archiveCleaning,
  cleaningPlan,
  deleteCleaning,
  saveCleaningTask,
  saveZone,
} from "@/lib/services/haccp/haccp-nettoyage-plan";
import { recordCleaning } from "@/lib/services/haccp/haccp-nettoyage-releves";
import { saveChecklistTemplate, submitChecklist } from "@/lib/services/haccp/haccp-listes-controle";
import { haccpNow, saveClosure, saveHaccpDaySettings } from "@/lib/services/haccp/haccp-now";
import { makeTenant, resetTestDatabase } from "./helpers";

/** C01-100 : le second passage du soir est vu de la même façon par l'accueil HACCP et par la page Nettoyage. */
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, tables: string;
// Lundi 14 décembre 2026, Paris = UTC + 1.
const at = (utc: string) => new Date(`2026-12-14T${utc}:00Z`);
const page = async (now: Date) => (await cleaningPlan(A.ctx, est, { now }))[0]!.tasks[0]!;
const home = async (now: Date) => (await haccpNow(A.ctx, est, now)).tasks.filter((t) => t.kind === "nettoyage");

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Nettoyage du soir");
  const co = await createCompany(A.ctx, { legalName: "Soir SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
  const zone = await saveZone(A.ctx, null, { establishmentId: est, name: "Salle" });
  tables = (
    await saveCleaningTask(A.ctx, null, { zoneId: zone.id, name: "Tables", frequency: "service", dueBy: "15:30" })
  ).id;
  const e = await createEmployee(A.ctx, {
    establishmentId: est,
    team: "Salle",
    firstName: "Max",
    birthName: "Fictif",
    contract: { kind: "cdi", startDate: "2026-01-01", position: "Serveur", weeklyHours: "35", hourlyRateGross: "12" },
  });
  await db.insert(schema.shifts).values({
    organizationId: A.ctx.organizationId,
    establishmentId: est,
    employeeId: e.id,
    team: "Salle",
    date: "2026-12-14",
    startTime: "10:00",
    endTime: "23:30",
    createdBy: A.ctx.userId,
  });
});
afterAll(async () => {
  await pool.end();
});

describe("nettoyage après chaque service, le soir", () => {
  it("le midi fait, rien n'est demandé avant 17 h", async () => {
    await recordCleaning(A.ctx, { establishmentId: est, taskIds: [tables] }, db, {}, at("14:10"));
    expect((await page(at("15:30"))).due).toBe(false);
    expect(await home(at("15:30"))).toEqual([]);
  });
  it("à 18 h, les deux écrans demandent le passage du soir, dû à la fermeture et pas en retard", async () => {
    expect(await page(at("17:00"))).toMatchObject({ due: true, late: false, limit: "23:30", dueBy: "15:30" });
    expect(await home(at("17:00"))).toMatchObject([
      { key: `nettoyage:${tables}:soir`, dueBy: "23:30", state: "plus_tard" },
    ]);
  });
  it("à 23 h 45 il est en retard ; fait, plus rien n'est demandé", async () => {
    expect(await page(at("22:45"))).toMatchObject({ due: true, late: true });
    expect((await home(at("22:45")))[0]).toMatchObject({ state: "en_retard" });
    await recordCleaning(A.ctx, { establishmentId: est, taskIds: [tables] }, db, {}, at("22:50"));
    expect((await page(at("22:55"))).due).toBe(false);
    expect(await home(at("22:55"))).toEqual([]);
  });
});

describe("poste sans heure, zone réactivée, liste envoyée deux fois (tour 18)", () => {
  const plan = async (now: Date) => (await cleaningPlan(A.ctx, est, { now })).flatMap((z) => z.tasks);
  it("C01-169 : un poste sans heure est en retard au même moment sur l'accueil et sur la page Nettoyage", async () => {
    const zone = await saveZone(A.ctx, null, { establishmentId: est, name: "Cuisine" });
    const sols = await saveCleaningTask(A.ctx, null, { zoneId: zone.id, name: "Sols", frequency: "jour" });
    const created = (createdAt: Date) =>
      db.update(schema.cleaningTasks).set({ createdAt }).where(eq(schema.cleaningTasks.id, sols.id));
    await created(new Date("2026-12-01T08:00:00Z"));
    const both = async (now: Date) => ({
      page: (await plan(now)).find((t) => t.id === sols.id)!,
      home: (await home(now)).find((t) => t.cleaningTaskId === sols.id),
    });
    let r = await both(at("13:30"));
    expect([r.page.limit, r.page.late, r.home!.dueBy, r.home!.state]).toEqual(["15:00", false, "15:00", "maintenant"]);
    r = await both(at("14:30"));
    expect([r.page.late, r.home!.state]).toEqual([true, "en_retard"]);
    await saveHaccpDaySettings(A.ctx, {
      establishmentId: est,
      readingTimes: [],
      alertAfterMinutes: 30,
      defaultDueBy: "17:00",
    });
    expect((await both(at("14:30"))).page).toMatchObject({ limit: "17:00", late: false });
    // Créé aujourd'hui après l'heure limite : attendu demain, sur les deux écrans.
    await created(at("17:00"));
    r = await both(at("18:00"));
    expect([r.page.late, r.home]).toEqual([false, undefined]);
    await created(new Date("2026-12-01T08:00:00Z"));
    expect((await both(at("18:00"))).page.late).toBe(true);
    await saveClosure(A.ctx, est, { from: "2026-12-14", to: "2026-12-14" });
    expect((await both(at("18:00"))).page.late).toBe(false);
  });
  it("C01-170 : une zone supprimée puis réactivée retrouve ses postes, sauf celui retiré avant", async () => {
    const z = (await cleaningPlan(A.ctx, est)).find((x) => x.zone.name === "Salle")!.zone;
    const bar = await saveCleaningTask(A.ctx, null, { zoneId: z.id, name: "Bar", frequency: "jour" });
    await archiveCleaning(A.ctx, "task", bar.id, true);
    expect(await deleteCleaning(A.ctx, "zone", z.id)).toBe("archived");
    // C01-402 : un collègue la retire aussi, depuis une page restée ouverte.
    await archiveCleaning(A.ctx, "zone", z.id, true);
    await archiveCleaning(A.ctx, "zone", z.id, false);
    const salle = (await cleaningPlan(A.ctx, est)).find((x) => x.zone.id === z.id)!;
    expect(salle.tasks.map((t) => t.name)).toEqual(["Tables"]);
  });
  it("C01-171, C01-172 : modifier une liste garde son moment ; deux envois simultanés, une seule ligne", async () => {
    const v = { establishmentId: est, name: "Ouverture", items: ["Lavabo"] };
    const t = await saveChecklistTemplate(A.ctx, null, { ...v, moment: "ouverture", team: "Salle" });
    expect(await saveChecklistTemplate(A.ctx, t.id, v)).toMatchObject({ moment: "ouverture", team: "Salle" });
    expect((await saveChecklistTemplate(A.ctx, t.id, { ...v, moment: null })).moment).toBeNull();
    const clientRef = crypto.randomUUID();
    const send = () =>
      submitChecklist(A.ctx, {
        templateId: t.id,
        answers: [{ answer: "non", comment: "Lavabo réparé à midi" }],
        clientRef,
      });
    const [a, b] = await Promise.all([send(), send()]);
    expect(a.id).toBe(b.id);
  });
});
