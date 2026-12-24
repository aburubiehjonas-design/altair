import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { cleaningPlan, recordCleaning, saveCleaningTask, saveZone } from "@/lib/services/haccp/haccp-routines";
import { haccpNow } from "@/lib/services/haccp/haccp-now";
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
