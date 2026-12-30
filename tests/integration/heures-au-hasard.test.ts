/**
 * Audit 360° RH (tour 45) : un mois tiré au hasard (services validés, pointés, absences, nuits, coupures, pointages incomplets)
 * donne les mêmes heures à la paie, à la masse salariale, au planning de la comptable, à la bande d'heures et à Mon espace.
 */
import { afterAll, beforeAll, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { loadAccessContext } from "@/lib/services/core/access";
import { grantEmployeeAccess } from "@/lib/services/team/employee-acces";
import { monthlyWorkedHours } from "@/lib/services/team/employee-file";
import { absenceWhileEmployed } from "@/lib/services/team/expected-shifts";
import { hourBankBalances } from "@/lib/services/team/hour-bank";
import { myMonthHours } from "@/lib/services/team/my-counters";
import { leaveCounters } from "@/lib/services/team/leave";
import { absencesOfPeriod } from "@/lib/services/team/rh-overview";
import { payrollMonth } from "@/lib/services/team/payroll";
import { payrollCostInputs } from "@/lib/services/team/payroll-cost";
import { presenceMonths, presenceSheet } from "@/lib/services/team/presence-sheet";
import { cumulativeBalances } from "@/lib/services/team/planning-cumuls";
import { monthPlanningData } from "@/lib/services/team/planning-export-mois";
import { setWeekPublished } from "@/lib/services/team/planning-publication";
import { addContract } from "@/lib/services/team/team-contrats";
import { getPayrollTracking } from "@/lib/services/team/payroll-tracking";
import { createEmployee } from "@/lib/services/team/team";
import { workedDays } from "@/lib/services/team/holiday-rights";
import { yearCounters } from "@/lib/services/finance/month-close-annee";
import { gridStyle, rowCounts } from "@/lib/team/planning-month-grille";
import { cpCounted } from "@/lib/team/leave";
import { chooseDayMinutes } from "@/lib/team/day-hours";
import { addDays, fmtHours } from "@/lib/team/planning";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, est: string, est2: string;
const emps: string[] = [];
/** Tirage reproductible. */
let seed = Number(process.env.GRAINE ?? 20261225);
const pick = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
const one = <T>(l: readonly T[]): T => l[pick(l.length)]!;
const CONTRACTS = ["39", "35", "42", "24", "30.5"];
const SERVICES = [
  ["10:00", "15:00", 0],
  ["11:15", "15:45", 30],
  ["18:00", "23:30", 20],
  ["19:00", "02:00", 30],
  ["22:00", "06:00", 45],
  ["09:00", "17:30", 60],
] as const;

/** Contrats qui bougent en juin : avenant d'horaires, départ, embauche, ou les trois. */
async function contractsMove() {
  const C = schema.employeeContracts;
  for (let i = 0; i < emps.length; i++) {
    const start = addDays("2026-06-02", pick(10));
    const amend = addDays("2026-06-13", pick(8));
    const end = addDays("2026-06-22", pick(6));
    const where = eq(C.employeeId, emps[i]!);
    if (i % 5 === 1 || i % 5 === 3) await db.update(C).set({ startDate: start }).where(where);
    if (i % 5 === 2) {
      await db.update(C).set({ endDate: end, endReason: "demission" }).where(where);
      await db.update(schema.employees).set({ archivedAt: new Date() }).where(eq(schema.employees.id, emps[i]!));
    }
    if (i % 5 === 0 || i % 5 === 3) {
      const [c] = await db.select().from(C).where(where);
      await addContract(A.ctx, emps[i]!, {
        kind: "cdi",
        position: "Serveur",
        hourlyRateGross: "14",
        weeklyHours: one(["35", "39", "28"]),
        partTimeSchedule: "Du mardi au samedi, 11 h à 16 h 36",
        startDate: amend,
        amendsId: c!.id,
        retroReason: "Avenant saisi après coup (test)",
      });
    }
  }
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Hasard");
  const co = await createCompany(A.ctx, { legalName: "Hasard SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Hasard Paris" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Hasard Lyon" })).id;
  const org = { organizationId: A.org.id, establishmentId: est };
  const shifts: (typeof schema.shifts.$inferInsert)[] = [],
    events: (typeof schema.clockEvents.$inferInsert)[] = [],
    absences: (typeof schema.planningAbsences.$inferInsert)[] = [];
  for (let i = 0; i < 10; i++) {
    const { id } = await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: `Nora${String.fromCharCode(65 + i)}`,
      birthName: "Exemple",
      email: `nora.${i}@test.local`,
      contract: {
        kind: "cdi",
        startDate: "2026-01-01",
        position: "Serveur",
        weeklyHours: CONTRACTS[i % CONTRACTS.length],
        hourlyRateGross: "13",
      },
    });
    emps.push(id);
    await grantEmployeeAccess(A.ctx, id, undefined, ["planning"], "soleil75-paris");
    // Juin 2026 : quatre semaines entières, du lundi 1er au dimanche 28.
    for (let n = 0; n < 28; n++) {
      const date = addDays("2026-06-01", n);
      const used = new Set<number>();
      for (let k = pick(3); k > 0; k--) used.add(pick(SERVICES.length));
      // Les cinq derniers font un jour sur trois en prêt, dans l'autre restaurant de la même société.
      const at2 = { ...org, establishmentId: i < 5 || pick(3) ? est : est2 };
      // Pas de services qui se chevauchent : un midi, un soir.
      const day = [...used].filter((x, _, l) => (x < 2 ? x === Math.min(...l) : x === Math.max(...l)));
      for (const x of day) {
        // Un jour sur deux, le deuxième service se fait dans l'autre restaurant (C02-291).
        const site = i >= 5 && x !== day[0] && n % 2 ? (at2.establishmentId === est ? est2 : est) : at2.establishmentId;
        const [startTime, endTime, breakMinutes] = SERVICES[x]!;
        const done = pick(3) === 0;
        const moved = done && pick(2) === 0;
        shifts.push({
          ...at2,
          establishmentId: site,
          employeeId: id,
          date,
          startTime,
          endTime,
          breakMinutes,
          team: "Salle",
          createdBy: A.ctx.userId,
          validatedAt: done ? new Date("2026-07-01T10:00:00Z") : null,
          validatedBy: done ? A.ctx.userId : null,
          noShow: done && pick(6) === 0,
          actualStart: moved ? one(["10:10", "18:05", "19:20"]) : null,
          actualEnd: moved ? one(["23:15", "00:40", "20:05"]) : null,
          meals: pick(3) ? 0 : one([1, 2]),
          actualBreakMinutes: moved ? one([0, 15, 40]) : null,
        });
      }
      if (pick(3) === 0) {
        const from = one([10, 11, 18]);
        const status = one(["ok", "ok", "ok", "a_valider"]);
        const at = (h: number, m: number) => new Date(`${date}T${String(h - 2).padStart(2, "0")}:${m}:00Z`);
        const add = (kind: "in" | "break_start" | "break_end" | "out", when: Date) =>
          events.push({
            mealTaken: kind === "out" ? one([null, true, false]) : null,
            ...at2,
            employeeId: id,
            kind,
            at: when,
            day: date,
            source: "borne",
            status,
            createdBy: A.ctx.userId,
          });
        add("in", at(from, 10 + pick(40)));
        if (pick(3) === 0) {
          add("break_start", at(from + 2, 10));
          add("break_end", at(from + 2, 35));
        }
        if (pick(5)) add("out", at(from + 4, 10 + pick(40)));
      }
      if (pick(7) === 0) {
        // Sans prêt : pas de congés payés non plus, le contrôle des majorations ci-dessous reste une règle toute simple.
        const kind = one([
          "maladie",
          i < 5 ? "maladie" : "conge_paye",
          "repos_hebdo",
          "sans_solde",
          "recup_bande",
          "accident_travail",
        ]);
        absences.push({
          organizationId: A.org.id,
          employeeId: id,
          date,
          kind: kind as never,
          part: one(["journee", "journee", "matin", "apres_midi"]),
          createdBy: A.ctx.userId,
        });
        // Une fois sur deux, l'autre moitié de la journée est prise par un autre motif (C02-278).
        const half = absences.at(-1)!;
        if (half.part !== "journee" && pick(2))
          absences.push({
            ...half,
            kind: one(["maladie", "sans_solde", "formation"]) as never,
            part: half.part === "matin" ? "apres_midi" : "matin",
          });
      }
    }
  }
  await db.insert(schema.shifts).values(shifts);
  await db.insert(schema.clockEvents).values(events);
  await db.insert(schema.planningAbsences).values(absences);
  for (const m of ["2026-06-01", "2026-06-08", "2026-06-15", "2026-06-22"])
    for (const e of [est, est2]) await setWeekPublished(A.ctx, e, m, true);
}, 60_000);
afterAll(async () => {
  await pool.end();
});

const sameEverywhere = async (moved: boolean) => {
  const pays = [await payrollMonth(A.ctx, est, "2026-06"), await payrollMonth(A.ctx, est2, "2026-06")];
  const grid = (await monthPlanningData(A.ctx, est, "2026-06")).groups.flatMap((g) => g.rows);
  const cost = await payrollCostInputs(A.ctx, [est, est2], { from: "2026-06-01", to: "2026-06-30" });
  const bank = await hourBankBalances(A.ctx, est, "2026-06-28");
  const absent = await absencesOfPeriod(A.ctx, est, { from: "2026-06-01", to: "2026-06-30" });
  const cumul = await cumulativeBalances(A.ctx, est, "2026-06-22");
  const leave = await leaveCounters(A.ctx, { establishmentIds: [est], filter: "tous", today: "2026-07-01" });
  const night = await workedDays(A.ctx, emps, "2026-07-05", { from: "2026-06-01" }, db);
  const contracts = await db.select().from(schema.employeeContracts).orderBy(schema.employeeContracts.startDate);
  const year = await yearCounters(A.ctx, emps, [], contracts, "2026-06-30", db);
  const seen = [];
  const across = { same: 0, waiting: 0 };
  for (const id of emps) {
    const [e] = await db.select().from(schema.employees).where(eq(schema.employees.id, id));
    const [here, there] = pays.map((p) => p.rows.find((r) => r.employee.id === id)?.workedMin ?? 0);
    const mine = (await myMonthHours((await loadAccessContext(e!.userId!, A.org.id))!, "2026-06"))!;
    const b = bank.find((x) => x.id === id)!;
    const text = fmtHours(here! + there!);
    // Heures majorées de chaque semaine, recomptées à la main : 36e à 39e, 40e à 43e, 44e et plus.
    if (emps.indexOf(id) < 5 && !moved) {
      const row = pays[0]!.rows.find((r) => r.employee.id === id)!;
      const over = (from: number, to: number) =>
        mine.weeks.reduce((t, w) => t + Math.max(0, Math.min(w.minutes, to * 60) - from * 60), 0);
      expect(row.split).toMatchObject({ ot10: over(35, 39), ot20: over(39, 43), ot50: over(43, 168) });
    }
    // Repas et jours d'absence : la paie, la feuille du mois et l'onglet Absences comptent pareil (C02-151).
    const row = pays[0]!.rows.find((r) => r.employee.id === id)!;
    const sheet = grid.find((r) => r.name.includes(e!.firstName))!;
    expect([e!.firstName, sheet.meals]).toEqual([e!.firstName, row.meals]);
    const days = Object.entries(row.absences).filter(([k, v]) => k !== "repos_hebdo" && Number(v) > 0);
    expect([e!.firstName, Object.fromEntries(days)]).toEqual([
      e!.firstName,
      // L'onglet compte en demi-journées.
      Object.fromEntries(
        Object.entries(absent.lines.find((l) => l.id === id)?.byKind ?? {}).map(([k, v]) => [k, v / 2]),
      ),
    ]);
    // Congés retirés du compteur (la période commence le 1er juin) : les mêmes jours que dans l'onglet et l'export.
    const cp = leave.find((r) => r.employee.id === id)!.cp;
    const taken = Number(cp.takenPrev) + Number(cp.takenCur);
    const tab = Number(absent.lines.find((l) => l.id === id)?.cpCounted ?? 0);
    const counted = cpCounted(row.absenceDates.conge_paye ?? [], cp.unit).toNumber();
    expect([e!.firstName, taken, counted]).toEqual([e!.firstName, counted, tab]);
    // Totaux par motif au pied du planning remis au comptable : les mêmes jours que la préparation de la paie (C02-280).
    const paid = new Map<string, number>();
    for (const [k, v] of days) paid.set(gridStyle(k).code, (paid.get(gridStyle(k).code) ?? 0) + Number(v));
    const total = [...rowCounts(sheet.cells)].filter(([k]) => k !== "R" && k !== "NV").sort();
    expect([e!.firstName, total]).toEqual([e!.firstName, [...paid].sort()]);
    // Heures de nuit : le droit à repos de l'année et la paie, restaurant par restaurant.
    const nights = [...(night.get(id)?.values() ?? [])].reduce((t, d) => t + d.nightMin, 0);
    const paidNights = pays.reduce((t, p) => t + (p.rows.find((r) => r.employee.id === id)?.nightMin ?? 0), 0);
    expect([e!.firstName, nights]).toEqual([e!.firstName, paidNights]);
    // « Mes heures » dit les mêmes nuits et les mêmes repas pour les semaines de cette paie (tour 174).
    const paidMeals = pays.reduce((t, p) => t + (p.rows.find((r) => r.employee.id === id)?.meals ?? 0), 0);
    expect([e!.firstName, mine.pay.night, mine.pay.meals]).toEqual([e!.firstName, paidNights, paidMeals]);
    // Heures au-delà du contrat : la somme des lignes de paie des deux restaurants, celle que lit le salarié (tour 247).
    const lines = pays.flatMap((p) => p.rows.filter((r) => r.employee.id === id));
    const add = (f: (r: (typeof lines)[number]) => number) => lines.reduce((t, r) => t + f(r), 0);
    const paidBeyond = [
      add((r) => r.split.complementary),
      add(
        (r) => r.split.ot10 + r.split.ot20 + r.split.ot50 - r.contractOt.ot10 - r.contractOt.ot20 - r.contractOt.ot50,
      ),
    ];
    const told = [mine.beyond?.complementary ?? 0, mine.beyond?.overtime ?? 0];
    expect([e!.firstName, mine.pay.minutes]).toEqual([e!.firstName, add((r) => r.workedMin)]);
    // Heures seulement prévues dans l'autre restaurant : la paie les attend, et le contrôle du mois le dit.
    if (lines.every((r) => r.pendingAcrossWeeks.length === 0)) {
      expect([e!.firstName, told]).toEqual([e!.firstName, paidBeyond]);
      across.same++;
    } else across.waiting++;
    // Heures au-delà de 35 h depuis janvier (Fin de mois) : les semaines du mois, les mêmes que dans Mon espace (C02-292).
    if (!moved && Number(CONTRACTS[emps.indexOf(id) % CONTRACTS.length]) >= 35) {
      const beyond = mine.weeks.reduce((t, w) => t + Math.max(0, w.minutes - 35 * 60), 0);
      expect([e!.firstName, year.overtimeYear.find((x) => x.id === id)?.hours]).toEqual([
        e!.firstName,
        Math.round(beyond / 6) / 10,
      ]);
    }
    // Relevé d'heures de la fiche (et du document à signer).
    const [sheetMonth] = await monthlyWorkedHours(A.ctx, id, { months: 1, today: "2026-06-30" });
    seen.push({
      who: e!.firstName,
      paie: text,
      ici: fmtHours(here!),
      masse: fmtHours(cost.days.filter((d) => d.employeeId === id).reduce((t, d) => t + d.minutes, 0)),
      grille: grid.find((r) => r.name.includes(e!.firstName))?.hours,
      espace: fmtHours(mine.total),
      releve: fmtHours(sheetMonth?.minutes ?? 0),
      bande: b.balance,
      cumul: cumul.get(id)?.minutes,
    });
  }
  expect(across.same).toBeGreaterThan(4);
  if (!process.env.GRAINE) expect(across.waiting).toBeGreaterThan(0);
  expect(seen.some((s) => s.paie !== "0h")).toBe(true);
  if (process.env.VOIR) console.table(seen);
  // Masse salariale : un service seulement prévu cède aux heures faites ce jour-là dans l'autre restaurant, et elle le signale
  // (FIN-PAYROLL-001). Les cinq premiers ne sont jamais prêtés : mêmes heures, sans rien ajouter.
  const paid = pays.flatMap((p) => p.rows).reduce((t, r) => t + (emps.includes(r.employee.id) ? r.workedMin : 0), 0);
  const superseded = cost.notes.reduce((t, n) => t + (n.supersededMinutes ?? 0), 0);
  expect(cost.days.reduce((t, d) => t + d.minutes, 0) + superseded).toBe(paid);
  for (const [i, s] of seen.entries()) {
    const masse = i < 5 ? s.paie : s.masse;
    expect(s).toEqual({ ...s, masse, grille: s.ici, espace: s.paie, releve: s.paie, cumul: s.bande });
  }
};

const sameSheet = async () => {
  const NOW = new Date("2026-07-05T10:00:00Z");
  let compared = 0;
  for (const e of [est, est2]) {
    const sheet = await presenceSheet(A.ctx, e, "mois", "2026-06-01", NOW);
    const months = await presenceMonths(A.ctx, e, ["2026-06"], NOW);
    const shifts = await db.select().from(schema.shifts).where(eq(schema.shifts.establishmentId, e));
    const events = await db.select().from(schema.clockEvents).where(eq(schema.clockEvents.establishmentId, e));
    // Un congé resté après le départ n'est plus compté (C02-180).
    const absences = await db.select().from(schema.planningAbsences).where(absenceWhileEmployed());
    const pay = await payrollMonth(A.ctx, e, "2026-06");
    // Suivi de la paie (prévu, réel) : le réel est le total de la feuille, heures seulement prévues exclues.
    const june = { from: "2026-06-01", to: "2026-06-30" };
    const track = await getPayrollTracking(A.ctx, e, june, "2026-07-05");
    expect(track.actualMinutes).toBe(sheet.rows.reduce((t, r) => t + r.workedMin, 0));
    for (const r of sheet.rows) {
      const id = r.employee.id;
      // Le dossier de contrôle résume le même mois avec un autre calcul.
      expect([r.employee.name, months.get(id)?.[0]?.daysMissing]).toEqual([r.employee.name, r.daysMissing]);
      let planned = 0;
      for (const d of r.days) {
        const h = chooseDayMinutes(
          // Un service gardé sous une absence de la journée n'est pas attendu (expectedShift).
          shifts.filter(
            (s) =>
              s.employeeId === id &&
              s.date === d.date &&
              d.planned.some((p) => p.start === s.startTime && p.end === s.endTime),
          ),
          events.filter((x) => x.employeeId === id && x.day === d.date),
          { plannedFallback: "any" },
        );
        if (h.method === "planning") planned += h.minutes - (d.workedMin ?? 0);
        else {
          expect([r.employee.name, d.date, d.workedMin ?? 0]).toEqual([r.employee.name, d.date, h.minutes]);
          compared++;
        }
        const off = absences.some((a) => a.employeeId === id && a.date === d.date);
        if (e === est) expect([d.date, d.absences.length > 0]).toEqual([d.date, off]);
      }
      // La paie ajoute seulement les services prévus que rien ne confirme encore.
      const total = pay.rows.find((x) => x.employee.id === id)?.workedMin ?? 0;
      expect([r.employee.name, r.workedMin + planned]).toEqual([r.employee.name, total]);
    }
  }
  expect(compared).toBeGreaterThan(80);
};

it("mêmes heures partout sur un mois tiré au hasard", () => sameEverywhere(false));
it("feuille de présence : mêmes heures que la paie, jour par jour", sameSheet);

it("contrats qui bougent en cours de mois : toujours les mêmes heures partout (tour 72)", async () => {
  const before = await payrollMonth(A.ctx, est, "2026-06");
  await contractsMove();
  const after = await payrollMonth(A.ctx, est, "2026-06");
  // Le mois a bien changé : les services prévus après un départ ne comptent plus. D'autres tirages (GRAINE) n'en ont aucun.
  if (!process.env.GRAINE) expect(after.rows.map((r) => r.workedMin)).not.toEqual(before.rows.map((r) => r.workedMin));
  await sameEverywhere(true);
  await sameSheet();
}, 60_000);
