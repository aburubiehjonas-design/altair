/** Bande d'heures (v0.241) : compteur semaine par semaine, récupération RB, paie sur la base du contrat, export du mois. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createShift, monthPlanningData, setAbsence } from "@/lib/services/team/planning";
import {
  asBankDays,
  hourBankBalances,
  hourBankEnabled,
  hourBankYearEndAlert,
  setHourBank,
} from "@/lib/services/team/hour-bank";
import { payrollMonth } from "@/lib/services/team/payroll";
import { addDays } from "@/lib/team/planning";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, karim: string;
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/** Planifie `minutes` sur la semaine du lundi `monday`, 7 h par jour au plus, en sautant les jours `skip`. */
async function plan(monday: string, minutes: number, skip: number[] = []) {
  let left = minutes;
  for (let i = 0; i < 7 && left > 0; i++) {
    if (skip.includes(i)) continue;
    const m = Math.min(left, 7 * 60);
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: karim,
      date: addDays(monday, i),
      startTime: "09:00",
      endTime: hhmm(9 * 60 + m),
    });
    left -= m;
  }
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Bande");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Bande SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bande Paris" })).id;
  karim = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Cuisine",
      firstName: "Karim",
      birthName: "Exemple",
      contract: {
        kind: "cdi",
        startDate: "2026-01-05",
        position: "Chef de cuisine",
        weeklyHours: "39",
        hourlyRateGross: "14",
      },
    })
  ).id;
  // L'exemple du porteur : 42, 45, 35, 34, 44, 40, 33 heures (S7 avec une journée de récupération RB).
  const weeks = [42, 45, 35, 34, 44, 40, 33];
  for (const [i, h] of weeks.entries()) await plan(addDays("2026-01-05", 7 * i), h * 60, i === 6 ? [6] : []);
  await setAbsence(A.ctx, { employeeId: karim, date: addDays("2026-01-05", 7 * 6 + 6), kind: "recup_bande" });
  // S8 : 4 jours de 7 h 48 + un congé payé (1/5 de 39 h) = 39 h, écart nul.
  for (let i = 0; i < 4; i++)
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: karim,
      date: addDays("2026-02-23", i),
      startTime: "09:00",
      endTime: "16:48",
    });
  await setAbsence(A.ctx, { employeeId: karim, date: "2026-02-27", kind: "conge_paye" });
});
afterAll(async () => {
  await pool.end();
});

describe("bande d'heures", () => {
  it("compteur de l'exemple : +3, +9, +5, 0, +5, +6, 0 ; RB et congé payé", async () => {
    const [k] = await hourBankBalances(A.ctx, est, "2026-03-01");
    expect(k!.name).toBe("Karim Exemple");
    expect(k!.contractMinutes).toBe(39 * 60);
    expect(k!.weeks.map((w) => [w.label, w.base / 60, w.done / 60, w.diff / 60, w.balance / 60])).toEqual([
      ["S2", 39, 42, 3, 3],
      ["S3", 39, 45, 6, 9],
      ["S4", 39, 35, -4, 5],
      ["S5", 39, 34, -5, 0],
      ["S6", 39, 44, 5, 5],
      ["S7", 39, 40, 1, 6],
      ["S8", 39, 33, -6, 0],
      ["S9", 39, 39, 0, 0],
    ]);
    expect(k!.weeks[6]!.rbDays).toBe(1);
    expect(k!.balance).toBe(0);
    // Solde au 24 janvier (S4) : +5 h ; 1 jour de 7 h 48 → 1 jour de RB à poser (arrondi à la demi-journée).
    const [mid] = await hourBankBalances(A.ctx, est, "2026-01-24");
    expect(mid!.balance).toBe(5 * 60);
    expect(mid!.daysToPost).toBe(1);
  });

  it("v0.264 : journée de 8 h pour les jours à poser, détail jour par jour à la minute", async () => {
    // Fin S3 : +9 h = 1 journée de 8 h et 1 h → 1,5 jour de RB (arrondi à la demi-journée supérieure).
    const [k] = await hourBankBalances(A.ctx, est, "2026-01-17");
    expect(k!.balance).toBe(9 * 60);
    expect(k!.daysToPost).toBe(1.5);
    expect(asBankDays(9 * 60)).toEqual({ days: 1, minutes: 60 });
    expect(asBankDays(-(17 * 60 + 30))).toEqual({ days: 2, minutes: 90 });
    // S8 : 4 jours de 7 h 48 puis un congé payé crédité 1/5 de 39 h ; le week-end à 0.
    const [all] = await hourBankBalances(A.ctx, est, "2026-03-01");
    const s8 = all!.weeks.find((w) => w.label === "S9")!;
    expect(s8.days.map((d) => [d.done, d.absence])).toEqual([
      [468, null],
      [468, null],
      [468, null],
      [468, null],
      [468, "CP"],
      [0, null],
      [0, null],
    ]);
    expect(s8.days.reduce((n, d) => n + d.done, 0)).toBe(s8.done);
    expect(all!.weeks[6]!.days[6]!.absence).toBe("RB");
  });

  it("réglage par restaurant audité, paie sur la base du contrat, colonne de l'export, isolation", async () => {
    expect(await hourBankEnabled(A.ctx, est)).toBe(false);
    const before = (await payrollMonth(A.ctx, est, "2026-01")).rows[0]!;
    expect(before.split.ot20 + before.split.ot50).toBeGreaterThan(0); // S3 à 45 h : heures sup au-delà de 39 h.
    await setHourBank(A.ctx, est, true);
    expect(await hourBankEnabled(A.ctx, est)).toBe(true);
    const log = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "hour_bank.enable")));
    expect(log).toHaveLength(1);
    const p = await payrollMonth(A.ctx, est, "2026-01");
    expect(p.hourBank).toBe(true);
    // 4 semaines de janvier (lundis 5, 12, 19, 26) × 4 h structurelles (36e à 39e heure), rien au-delà.
    expect(p.rows[0]!.split).toMatchObject({ ot10: 4 * 4 * 60, ot20: 0, ot50: 0 });
    const m = await monthPlanningData(A.ctx, est, "2026-01");
    expect(m.groups[0]!.rows[0]!.bank).toBe("0h");
    const f = await monthPlanningData(A.ctx, est, "2026-02");
    expect(f.groups[0]!.rows[0]!.cells[21]).toMatchObject({ text: "RB", style: "recup_bande" });
    await expect(
      setHourBank({ ...A.ctx, role: "staff", permissions: new Set(["team.view"]) }, est, false),
    ).rejects.toThrow();
    await expect(setHourBank(B.ctx, est, false)).rejects.toThrow();
    await expect(hourBankBalances(B.ctx, est, "2026-03-01")).rejects.toThrow();
    expect(hourBankYearEndAlert("2026-10-31")).toBe(false);
    expect(hourBankYearEndAlert("2026-11-01")).toBe(true);
    expect(hourBankYearEndAlert("2027-01-03")).toBe(true);
    expect(hourBankYearEndAlert("2027-01-04")).toBe(false);
  });
});
