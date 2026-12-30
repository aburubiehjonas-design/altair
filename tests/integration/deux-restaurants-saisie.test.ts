/** Tour 244 : le planning dit où et quand la personne est prévue ailleurs, sans rien révéler d'un restaurant hors périmètre. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createShift } from "@/lib/services/team/planning";
import { getWeek } from "@/lib/services/team/planning-semaine";
import { shiftsAilleurs } from "@/lib/services/team/planning-ailleurs";
import { monthPlanningData } from "@/lib/services/team/planning-export-mois";
import { duplicateWeek } from "@/lib/services/team/planning-publication";
import { undoCopiedShifts } from "@/lib/services/team/planning-rapide";
import { updateShift } from "@/lib/services/team/planning";
import { setAbsence } from "@/lib/services/team/planning-absences";

let T: Awaited<ReturnType<typeof makeTenant>>;
let a: string, b: string, omar: string;
const LUNDI = "2027-01-11";

beforeAll(async () => {
  await resetTestDatabase();
  T = await makeTenant("Deux sites");
  const co = await createCompany(T.ctx, { legalName: "Société" });
  a = (await createEstablishment(T.ctx, { companyId: co.id, name: "Resto A" })).id;
  b = (await createEstablishment(T.ctx, { companyId: co.id, name: "Resto B" })).id;
  omar = (
    await createEmployee(T.ctx, {
      establishmentId: a,
      team: "Salle",
      firstName: "Omar",
      birthName: "Fictif",
      contract: { kind: "cdi", position: "Serveur", weeklyHours: "35", hourlyRateGross: "13", startDate: "2026-01-01" },
    } as never)
  ).id;
  const pose = (establishmentId: string, date: string, startTime: string, endTime: string) =>
    createShift(T.ctx, { establishmentId, employeeId: omar, team: "Salle", date, startTime, endTime, breakMinutes: 0 });
  await pose(b, "2027-01-12", "18:00", "23:30");
  await pose(a, "2027-01-13", "08:00", "12:00");
  await pose(a, "2027-01-10", "18:00", "23:00");
});
afterAll(async () => {
  await pool.end();
});

it("son restaurant voit le jour, le lieu et les horaires ; l'alerte de repos nomme les deux", async () => {
  const { shifts } = await shiftsAilleurs(T.ctx, a, LUNDI, { rows: [omar], loanable: [] });
  expect(shifts.map(({ id: _, ...x }) => x)).toEqual([
    { employeeId: omar, date: "2027-01-10", startTime: "18:00", endTime: "23:00" },
    { employeeId: omar, date: "2027-01-12", startTime: "18:00", endTime: "23:30", away: true, place: "Resto B" },
  ]);
  const w = await getWeek(T.ctx, a, LUNDI);
  expect(w.alerts.map((x) => x.message)).toContain(
    "Repos de 8h30 avant le 13/01 (Resto B, puis Resto A) : 11 h minimum",
  );
});

it("compte limité à son restaurant : le jour seulement, ni le lieu ni les horaires", async () => {
  const ctx = { ...T.ctx, establishmentIds: [a] } as typeof T.ctx;
  const { shifts } = await shiftsAilleurs(ctx, a, LUNDI, { rows: [omar], loanable: [] });
  const away = shifts.find((x) => x.away)!;
  expect(Object.keys(away).sort()).toEqual(["away", "date", "employeeId", "id"]);
  const w = await getWeek(ctx, a, LUNDI);
  expect(JSON.stringify(w.alerts)).not.toContain("Resto B");
  await expect(shiftsAilleurs(ctx, b, LUNDI, { rows: [omar], loanable: [] })).rejects.toThrow();
});

it("prêtable : son congé est connu du restaurant qui veut le planifier", async () => {
  await setAbsence(T.ctx, { employeeId: omar, date: "2027-01-20", kind: "conge_paye" } as never);
  const { absences } = await shiftsAilleurs(T.ctx, b, "2027-01-18", { rows: [], loanable: [omar] });
  expect(absences).toMatchObject([{ employeeId: omar, date: "2027-01-20", kind: "conge_paye" }]);
});

it("tableau du mois : un jour passé ailleurs n'est pas un repos", async () => {
  const [e] = await db.select().from(schema.employees).where(eq(schema.employees.id, omar));
  const m = await monthPlanningData(T.ctx, a, "2027-01");
  const r = m.groups.flatMap((g) => g.rows).find((x) => x.name === `${e!.firstName} ${e!.lastName}`)!;
  expect(r.cells[11]).toMatchObject({ text: "Prêt", style: "prete" });
  expect(r.cells[12]).toMatchObject({ style: "work" });
  expect(r.cells[13]).toMatchObject({ text: "R" });
});

it("copie de semaine : pas par-dessus un shift de l'autre restaurant ; l'annuler garde un shift corrigé depuis", async () => {
  const base = { employeeId: omar, team: "Salle", breakMinutes: 0 };
  for (const [date, startTime] of [
    ["2027-02-01", "09:00"],
    ["2027-02-02", "10:00"],
    ["2027-02-03", "10:00"],
  ] as const)
    await createShift(T.ctx, { ...base, establishmentId: a, date, startTime, endTime: "15:00" });
  await createShift(T.ctx, { ...base, establishmentId: b, date: "2027-02-08", startTime: "12:00", endTime: "18:00" });
  const r = await duplicateWeek(T.ctx, a, "2027-02-01", "2027-02-08");
  expect(r.copied).toBe(2);
  expect(r.ignores).toMatchObject([{ date: "2027-02-08", raison: "ailleurs" }]);
  const S = schema.shifts;
  const [mardi] = await db.select().from(S).where(eq(S.date, "2027-02-09"));
  await updateShift(T.ctx, mardi!.id, {
    ...base,
    establishmentId: a,
    date: "2027-02-09",
    startTime: "11:00",
    endTime: "15:00",
  });
  expect(await undoCopiedShifts(T.ctx, r.ids)).toEqual({ retires: 1, gardes: 1 });
  expect(await db.select().from(S).where(eq(S.id, mardi!.id))).toMatchObject([{ startTime: "11:00" }]);
  // Même geste renvoyé après une coupure : rien de plus, aucune erreur.
  expect(await undoCopiedShifts(T.ctx, r.ids)).toEqual({ retires: 0, gardes: 1 });
});
