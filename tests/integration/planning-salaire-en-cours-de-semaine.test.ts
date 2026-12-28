/** Un salaire qui change en milieu de semaine : le tableau des heures, le jour par jour et la bande de coût disent pareil (C12-166). */
import { afterAll, beforeAll, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createShift } from "@/lib/services/team/planning";
import { getWeek } from "@/lib/services/team/planning-semaine";
import { planningCostStrip } from "@/lib/services/team/planning-strip";
import { weekPerformance } from "@/lib/services/team/planning-validation";
import { createEmployee } from "@/lib/services/team/team";
import { addContract } from "@/lib/services/team/team-contrats";
import { makeTenant, resetTestDatabase } from "./helpers";
import { aLaDate } from "../aides/horloge";

aLaDate("2026-12-28T11:00:00Z");

const C = schema.employeeContracts;
let A: Awaited<ReturnType<typeof makeTenant>>, est: string;
beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Augmentation");
  const co = await createCompany(A.ctx, { legalName: "Société Fictive" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Restaurant fictif" })).id;
});
afterAll(async () => {
  await pool.end();
});

it("augmentation au 1er janvier, un vendredi : 8 h à 13 € puis 8 h à 16 € partout", async () => {
  const contract = { kind: "cdi", position: "Serveur", weeklyHours: "35", startDate: "2026-01-05" };
  const e = await createEmployee(A.ctx, {
    establishmentId: est,
    team: "Salle",
    firstName: "Ana",
    birthName: "Fictive",
    contract: { ...contract, hourlyRateGross: "13" },
  } as never);
  const [premier] = await db.select().from(C).where(eq(C.employeeId, e.id));
  await addContract(A.ctx, e.id, {
    ...contract,
    hourlyRateGross: "16",
    startDate: "2027-01-01",
    amendsId: premier!.id,
  } as never);
  for (const date of ["2026-12-30", "2027-01-01"])
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: e.id,
      team: "Salle",
      date,
      startTime: "10:00",
      endTime: "18:00",
      breakMinutes: 0,
    });
  const w = await getWeek(A.ctx, est, "2026-12-28");
  expect(w.rows[0]!.cost?.toFixed(2)).toBe("232.00");
  expect(w.cost?.toFixed(2)).toBe("232.00");
  const p = await weekPerformance(A.ctx, est, "2026-12-28");
  const jour = (d: string) => p.days.find((x) => x.date === d)!.plannedCost?.toFixed(2);
  expect([jour("2026-12-30"), jour("2027-01-01")]).toEqual(["104.00", "128.00"]);
  const bande = await planningCostStrip(A.ctx, est, "2026-12-28");
  expect(Number(bande.week.cost)).toBe(232);
});

it("avenant de 39 h à 24 h le jeudi : la bande compte les heures en plus comme la paie (C19-323)", async () => {
  const contract = { kind: "cdi", position: "Cuisinier", hourlyRateGross: "15", startDate: "2026-01-05" };
  const e = await createEmployee(A.ctx, {
    establishmentId: est,
    team: "Cuisine",
    firstName: "Léo",
    birthName: "Fictif",
    contract: { ...contract, weeklyHours: "39" },
  } as never);
  const [premier] = await db.select().from(C).where(eq(C.employeeId, e.id));
  await addContract(A.ctx, e.id, {
    ...contract,
    weeklyHours: "24",
    startDate: "2027-02-04",
    amendsId: premier!.id,
  } as never);
  for (const d of ["01", "02", "03", "04", "05"])
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: e.id,
      team: "Cuisine",
      date: `2027-02-${d}`,
      startTime: "10:00",
      endTime: "17:00",
      breakMinutes: 0,
    });
  // Seuil de la semaine : (3 × 39 h + 4 × 24 h) ÷ 7 = 1 826 min ; 35 h prévues, donc 274 min en plus (660 avant).
  expect((await planningCostStrip(A.ctx, est, "2027-02-01")).week.extraMinutes).toBe(274);
});
