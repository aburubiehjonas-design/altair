import { createPayrollBonus } from "@/lib/services/team/payroll-bonuses";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { Money, D, computePayrollEstimate } from "@/lib/finance";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createShift } from "@/lib/services/team/planning";
import { setWeekPublished } from "@/lib/services/team/planning-publication";
import { validateShift, weekPerformance } from "@/lib/services/team/planning-validation";
import { addManualEvent } from "@/lib/services/team/clock-corrections";
import { importSalesFile } from "@/lib/services/finance/sales";
import { planningCostStrip } from "@/lib/services/team/planning-strip";
import { payrollCostInputs, savePayrollParameters } from "@/lib/services/team/payroll-cost";
import { getPayrollTracking, PayrollTrackingError } from "@/lib/services/team/payroll-tracking";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, other: string;
const week = { from: "2026-11-02", to: "2026-11-08" };
const today = "2026-11-04";
const as = (role: AccessContext["role"], establishmentIds: string[] | null = null): AccessContext => ({
  ...A.ctx,
  role,
  establishmentIds,
});

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Suivi");
  B = await makeTenant("SuiviAutre");
  const co = await createCompany(A.ctx, { legalName: "Suivi SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie Suivi" })).id;
  other = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Suivi" })).id;
  const eva = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Eva",
      birthName: "Exemple",
      contract: {
        kind: "cdi",
        startDate: "2026-01-01",
        position: "Serveuse",
        weeklyHours: "35",
        hourlyRateGross: "12",
      },
    })
  ).id;
  const max = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Cuisine",
      firstName: "Max",
      birthName: "Fictif",
      contract: { kind: "cdi", startDate: "2026-01-01", position: "Commis", weeklyHours: "35", hourlyRateGross: "15" },
    })
  ).id;
  // Lundi : Eva 7 h planifiées, validées à 8 h. Mardi : Max 7 h planifiées, pointé 7 h 30. Mercredi : Eva 7 h, rien de réel.
  // Jeudi : Max 7 h planifiées (à venir).
  const s1 = await createShift(A.ctx, {
    establishmentId: est,
    employeeId: eva,
    date: "2026-11-02",
    startTime: "10:00",
    endTime: "17:00",
  });
  await validateShift(A.ctx, s1.id, { actualStart: "10:00", actualEnd: "18:00" });
  await createShift(A.ctx, {
    establishmentId: est,
    employeeId: max,
    date: "2026-11-03",
    startTime: "10:00",
    endTime: "17:00",
  });
  await addManualEvent(A.ctx, { employeeId: max, kind: "in", day: "2026-11-03", time: "10:00", reason: "Oubli" });
  await addManualEvent(A.ctx, { employeeId: max, kind: "out", day: "2026-11-03", time: "17:30", reason: "Oubli" });
  await createShift(A.ctx, {
    establishmentId: est,
    employeeId: eva,
    date: "2026-11-04",
    startTime: "10:00",
    endTime: "17:00",
  });
  await createShift(A.ctx, {
    establishmentId: est,
    employeeId: max,
    date: "2026-11-05",
    startTime: "10:00",
    endTime: "17:00",
  });
  await setWeekPublished(A.ctx, est, "2026-11-02", true);
  await savePayrollParameters(A.ctx, {
    establishmentId: est,
    effectiveFrom: "2026-01-01",
    employerChargePct: "40",
    laborAlertPct: "25",
    sourceNote: "Taux fictif",
  });
  const csv = [
    "date;reference;categorie;montant_ttc;taux_tva;montant_ht;couverts;mode_paiement",
    "2026-11-02;T1;Cuisine;440,00;10;;10;CB",
    "2026-11-03;T2;Cuisine;1100,00;10;;20;CB",
  ].join("\n");
  expect((await importSalesFile(A.ctx, { establishmentId: est, fileName: "s.csv", content: csv, today })).ok).toBe(
    true,
  );
});
afterAll(async () => {
  await pool.end();
});

describe("suivi de la masse salariale (FIN-PAYROLL-005 à 008)", () => {
  it("prévu, réel, écart, projection, ratio et jours au-dessus du seuil", async () => {
    const t = await getPayrollTracking(A.ctx, est, week, today);
    // Montants avec la provision de congés payés de 10 % (FIN-06, même calcul que Mon argent et Bénéfice).
    // Prévu : (Eva 14 h × 12 + Max 14 h × 15 = 378) × 1,1 = 415,80 brut ; × 1,4 = 582,12.
    expect(t.plannedGross.value).toBe("415.80");
    expect(t.plannedLoaded.value).toBe("582.12");
    // Réel : (Eva 8 h × 12 = 96 + Max 7 h 30 × 15 = 112,50) × 1,1 = 229,35 ; × 1,4 = 321,09.
    expect(t.actualLoaded.value).toBe("321.09");
    // Prévu sur lundi et mardi : (84 + 105) × 1,1 × 1,4 = 291,06 → écart 30,03.
    expect(t.variance.value).toBe("30.03");
    // Projection : 321,09 + aujourd'hui pas encore pointé (84 × 1,54 = 129,36) + jeudi (105 × 1,54 = 161,70) = 612,15.
    expect(t.projection.value).toBe("612.15");
    // Lundi : 147,84 ÷ 400 = 36,96 % (> 25 %) ; mardi : 173,25 ÷ 1 000 = 17,33 %.
    expect(t.days[0]!.ratioActual).toBe("36.96");
    expect(t.days[1]!.ratioActual).toBe("17.33");
    expect(t.daysOverThreshold).toEqual(["2026-11-02"]);
    expect(t.ratioActual.value).toBe("22.94"); // 321,09 ÷ 1 400
    expect(t.threshold).toMatchObject({ value: "25.00", sources: ["Paramètres de masse salariale"] });
    expect(t.teams.map((x) => x.key)).toEqual(["Cuisine", "Salle"]);
    expect(t.days[2]).toMatchObject({ date: "2026-11-04", actual: null, unconfirmedMinutes: 420 });
  });

  it("lecture seule : totaux sans détail ; sans droit Finance, autre établissement ou autre organisation : refus", async () => {
    const v = await getPayrollTracking(as("viewer"), est, week, today);
    expect(v.actualLoaded.value).toBe("321.09");
    expect(v.withDetail).toBe(false);
    expect(v.days).toEqual([]);
    expect(v.teams).toEqual([]);
    // Contrôleur de gestion : les jours pour piloter, pas les montants d'un poste tenu par une seule personne (C02-131).
    const c = await getPayrollTracking(as("controller"), est, week, today);
    expect(c.days.length).toBeGreaterThan(0);
    expect([c.withGroups, c.positions, c.teams]).toEqual([false, [], []]);
    expect((await getPayrollTracking(as("accountant"), est, week, today)).positions.length).toBeGreaterThan(0);
    await expect(getPayrollTracking(as("chef"), est, week, today)).rejects.toThrow(PermissionDeniedError);
    await expect(getPayrollTracking(as("manager", [other]), est, week, today)).rejects.toThrow(PermissionDeniedError);
    await expect(getPayrollTracking(B.ctx, est, week, today)).rejects.toThrow(PermissionDeniedError);
    await expect(getPayrollTracking(A.ctx, est, { from: "2026-01-01", to: "2026-12-31" }, today)).rejects.toThrow(
      PayrollTrackingError,
    );
  });

  it("établissement sans heures : « Donnée manquante », jamais 0", async () => {
    const t = await getPayrollTracking(A.ctx, other, week, today);
    expect(t.plannedLoaded).toMatchObject({ value: null, status: "missing" });
    expect(t.actualLoaded).toMatchObject({ value: null, status: "missing" });
    expect(t.ratioActual.value).toBeNull();
  });

  it("salarié prêté à un autre restaurant de la société : même coût ici et dans le résultat (C19-074)", async () => {
    const [eva] = await db.select().from(schema.employees).where(eq(schema.employees.firstName, "Eva"));
    // Trois jours de 9 h au Bistrot, puis deux jours de 7 h à la Brasserie : 41 h dans la semaine.
    for (const [d, site, end] of [
      ["2026-10-05", other, "19:00"],
      ["2026-10-06", other, "19:00"],
      ["2026-10-07", other, "19:00"],
      ["2026-10-08", est, "17:00"],
      ["2026-10-09", est, "17:00"],
    ] as const) {
      const s = await createShift(A.ctx, {
        establishmentId: site,
        employeeId: eva!.id,
        date: d,
        startTime: "10:00",
        endTime: end,
      });
      await validateShift(A.ctx, s.id, { actualStart: "10:00", actualEnd: end });
    }
    const p = { from: "2026-10-05", to: "2026-10-11" };
    const t = await getPayrollTracking(A.ctx, est, p, today);
    // (14 h × 12 + 4 h à +10 % + 2 h à +20 %) × 1,1 × 1,4 = 177,60 × 1,54 = 273,50.
    expect(t.actualLoaded.value).toBe("273.50");
    const r = await getOperatingResult(A.ctx, [est], p);
    expect(
      Money.of(r.chargesByCategory.find((c) => c.category === "payroll")!.amountHt)
        .round()
        .toFixed(),
    ).toBe("273.50");
  });

  it("planning : coût chargé estimé à côté du brut (K-038)", async () => {
    const p = await weekPerformance(A.ctx, est, "2026-11-02");
    expect(p.loaded.coefficient).toBe("40.00");
    expect(p.loaded.planned?.toFixed(2)).toBe("529.20");
    expect(p.loaded.real?.toFixed(2)).toBe("134.40"); // seul le lundi est validé
  });
});

it("stagiaire : ni congés payés ni charges sous la franchise, même chiffre partout (C02-311)", async () => {
  const { id: ines } = await createEmployee(A.ctx, {
    establishmentId: other,
    team: "Cuisine",
    firstName: "Ines",
    birthName: "Fictif",
    contract: {
      kind: "stage",
      startDate: "2026-10-01",
      endDate: "2026-12-31",
      position: "Commis",
      weeklyHours: "35",
      hourlyRateGross: "4.50",
    },
  });
  const jour = "2026-11-02";
  const s = { establishmentId: other, employeeId: ines, date: jour, startTime: "10:00", endTime: "17:00" };
  const { id } = await createShift(A.ctx, s);
  await validateShift(A.ctx, id, { actualStart: "10:00", actualEnd: "17:00" });
  await savePayrollParameters(A.ctx, { establishmentId: other, effectiveFrom: "2026-01-01", employerChargePct: "40" });
  // 7 h × 4,50 € = 31,50 €, brut comme chargé.
  const t = await getPayrollTracking(A.ctx, other, week, today);
  expect([t.plannedGross.value, t.plannedLoaded.value]).toEqual(["31.50", "31.50"]);
  const perf = await weekPerformance(A.ctx, other, jour);
  expect([perf.loaded.planned?.toFixed(2), perf.loaded.real?.toFixed(2)]).toEqual(["31.50", "31.50"]);
  expect((await planningCostStrip(A.ctx, other, jour))!.week.cost).toBe("31.50");
  const period = { from: jour, to: jour };
  const pi = await payrollCostInputs(A.ctx, [other], period);
  const e = computePayrollEstimate({
    ...pi,
    period,
    establishmentIds: [other],
    payrollCharges: [],
    withDetail: false,
    isDemo: false,
  });
  expect([e.grossHt.value, e.loadedHt.value]).toEqual(["31.50", "31.50"]);

  // Une prime de 100 € : chargée (la franchise est déjà prise par la gratification), sans congés payés (C02-314).
  await createPayrollBonus(A.ctx, {
    establishmentId: other,
    employeeId: ines,
    date: jour,
    label: "Prime",
    amountGross: "100",
  });
  const apres = await getPayrollTracking(A.ctx, other, week, today);
  expect([apres.actualGross.value, apres.actualLoaded.value]).toEqual(["131.50", "171.50"]);
  const f = computePayrollEstimate({
    ...(await payrollCostInputs(A.ctx, [other], period)),
    period,
    establishmentIds: [other],
    payrollCharges: [],
    withDetail: false,
    isDemo: false,
  });
  expect([f.grossHt.value, f.loadedHt.value]).toEqual(["131.50", "171.50"]);
  expect(f.expenses.map((x) => new D(x.amountHt).toFixed(2))).toEqual(["171.50"]);
});

it("dirigeant non salarié rémunéré : charges comptées, sans congés payés, dans les deux calculs (C02-315)", async () => {
  const { id: max } = await createEmployee(A.ctx, {
    establishmentId: other,
    team: "Direction",
    firstName: "Max",
    birthName: "Fictif",
    contract: {
      kind: "dirigeant",
      startDate: "2026-10-01",
      position: "Gérant",
      weeklyHours: "35",
      hourlyRateGross: "20",
    },
  });
  const jour = "2026-11-04";
  await createShift(A.ctx, {
    establishmentId: other,
    employeeId: max,
    date: jour,
    startTime: "10:00",
    endTime: "17:00",
  });
  await savePayrollParameters(A.ctx, { establishmentId: other, effectiveFrom: "2026-01-01", employerChargePct: "40" });
  const period = { from: jour, to: jour };
  // 7 h × 20 € = 140 € ; × 1,40 = 196 €.
  const t = await getPayrollTracking(A.ctx, other, period, jour);
  expect([t.plannedGross.value, t.plannedLoaded.value]).toEqual(["140.00", "196.00"]);
  const pi = await payrollCostInputs(A.ctx, [other], period);
  expect(pi.days.map((d) => d.noLeave)).toEqual(pi.days.map(() => true));
});
