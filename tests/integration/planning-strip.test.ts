import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createShift } from "@/lib/services/team/planning";
import { setWeekBudget, validateShift } from "@/lib/services/team/planning-validation";
import { laborAlertThresholds, savePayrollParameters } from "@/lib/services/team/payroll-cost";
import {
  planningCostStrip,
  planningMonthTotals,
  planningObjectives,
  planningRealStrip,
  saveDayBudgets,
  savePlanningObjectives,
} from "@/lib/services/team/planning-strip";
import type { CaseObjectif } from "@/lib/finance/planning-objectives";
import { importSalesFile } from "@/lib/services/finance/sales";
import { saveBudget } from "@/lib/services/finance/budget";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, other: string, eva: string;
const monday = "2026-11-30";
const as = (role: AccessContext["role"], establishmentIds: string[] | null = null): AccessContext => ({
  ...A.ctx,
  role,
  establishmentIds,
});

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Bandeau");
  B = await makeTenant("BandeauAutre");
  const co = await createCompany(A.ctx, { legalName: "Bandeau SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie Bandeau" })).id;
  other = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Bandeau" })).id;
  eva = (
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
  // Eva : 9 h du lundi au vendredi (45 h, dont 10 h au-delà du contrat).
  for (const d of ["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"])
    await createShift(A.ctx, { establishmentId: est, employeeId: eva, date: d, startTime: "09:00", endTime: "18:00" });
  await savePayrollParameters(A.ctx, {
    establishmentId: est,
    effectiveFrom: "2026-01-01",
    employerChargePct: "40",
    laborAlertPct: "25",
    minProductivityHt: "60",
    sourceNote: "Taux fictif",
  });
});
afterAll(async () => {
  await pool.end();
});

describe("bandeau du planning (FIN-PAYROLL-009 à 011)", () => {
  it("coût par contrat avec majorations et charges ; sans ventes budgétées : « Donnée manquante »", async () => {
    const r = await planningCostStrip(A.ctx, est, "2026-12-02");
    expect(r.monday).toBe(monday);
    expect(r.week).toMatchObject({
      plannedMinutes: 2700,
      extraMinutes: 600,
      cost: "792.96",
      extraCost: "204.96",
      loaded: true,
      budget: null,
      productivity: null,
    });
    expect(r.minProductivity).toBe("60.00");
    expect(r.maxCostPct).toBe("25.00");
  });

  it("ventes budgétées : semaine répartie, jour saisi prioritaire, budget du mois à défaut", async () => {
    await setWeekBudget(A.ctx, est, monday, { salesForecastHt: "7000" });
    let r = await planningCostStrip(A.ctx, est, monday);
    expect(r.days.map((d) => d.budget?.value)).toEqual(Array(7).fill("1000.00"));
    expect(r.days[0]).toMatchObject({ maxMinutes: 1000, productivity: "111.11", costPct: "15.12", overCostPct: false });
    expect(r.week.budget).toEqual({ value: "7000.00", source: "semaine" });

    await saveDayBudgets(A.ctx, est, monday, { "2026-12-05": "2200" });
    r = await planningCostStrip(A.ctx, est, monday);
    expect(r.days[5]!.budget).toEqual({ value: "2200.00", source: "jour" });
    expect(r.days[0]!.budget).toEqual({ value: "800.00", source: "semaine" }); // (7 000 − 2 200) ÷ 6
    expect(r.week.budget!.value).toBe("7000.00");
    const logs = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "planning.day_budgets")));
    expect(logs).toHaveLength(1);

    // Un autre jour saisi ensuite n'efface pas le premier (C02-140).
    await saveDayBudgets(A.ctx, est, monday, { "2026-12-04": "900" });
    r = await planningCostStrip(A.ctx, est, monday);
    expect(r.days[4]!.budget).toEqual({ value: "900.00", source: "jour" });
    expect(r.days[5]!.budget).toEqual({ value: "2200.00", source: "jour" });
    await saveDayBudgets(A.ctx, est, monday, { "2026-12-04": "" });

    // Budget de la semaine : une case non touchée garde ce qu'un collègue y a mis (C02-141).
    await setWeekBudget(A.ctx, est, monday, { salesForecastHt: "7000", hoursBudget: "120" });
    await setWeekBudget(
      A.ctx,
      est,
      monday,
      { salesForecastHt: "8000", hoursBudget: "" },
      undefined,
      new Set(["hoursBudget"]),
    );
    const [week] = await db
      .select()
      .from(schema.planningWeeks)
      .where(and(eq(schema.planningWeeks.establishmentId, est), eq(schema.planningWeeks.weekStart, monday)));
    expect([Number(week!.salesForecastHt), Number(week!.hoursBudget)]).toEqual([8000, 120]);
    await saveDayBudgets(A.ctx, est, monday, { "2026-12-05": "" });
    await setWeekBudget(A.ctx, est, monday, { salesForecastHt: "" });
    await saveBudget(A.ctx, { establishmentId: est, month: "2026-11", revenueHt: "30000" });
    r = await planningCostStrip(A.ctx, est, monday);
    expect(r.days[0]!.budget).toEqual({ value: "1000.00", source: "mois" }); // 30 000 ÷ 30 jours
    expect(r.days[1]!.budget).toBeNull(); // décembre sans budget
  });

  it("droits, périmètre et isolation", async () => {
    await expect(saveDayBudgets(as("viewer"), est, monday, { "2026-12-01": "10" })).rejects.toThrow(
      PermissionDeniedError,
    );
    await expect(saveDayBudgets(as("manager", [other]), est, monday, { "2026-12-01": "10" })).rejects.toThrow(
      PermissionDeniedError,
    );
    await expect(planningCostStrip(B.ctx, est, monday)).rejects.toThrow(PermissionDeniedError);
    await expect(planningCostStrip(as("viewer"), est, monday)).rejects.toThrow(PermissionDeniedError);
    await expect(saveDayBudgets(A.ctx, est, monday, { "2026-12-01": "abc" })).rejects.toThrow(/Montant invalide/);
  });

  it("vue Réel (v0.361) : heures validées, sinon pointées ; jours à venir sans réel", async () => {
    const [mon] = await db
      .select()
      .from(schema.shifts)
      .where(and(eq(schema.shifts.employeeId, eva), eq(schema.shifts.date, monday)));
    await validateShift(A.ctx, mon!.id, { actualStart: "09:00", actualEnd: "17:00", actualBreakMinutes: 0 });
    const r = await planningRealStrip(A.ctx, est, monday, {
      today: "2026-12-01",
      clocked: new Map([
        [`${eva}|2026-12-01`, { minutes: 300 }],
        [`${eva}|2026-12-03`, { minutes: 999 }],
      ]),
    });
    expect(r.days.map((d) => d.plannedMinutes)).toEqual([480, 300, 0, 0, 0, 0, 0]);
    expect(r.days.map((d) => d.future)).toEqual([false, false, true, true, true, true, true]);
    expect(r.week.plannedMinutes).toBe(780);
    expect(r.days[0]!.budget).toBeNull(); // aucune vente de caisse importée : « Donnée manquante »
    const avenir = await planningRealStrip(A.ctx, est, "2026-12-07", { today: "2026-12-01", clocked: null });
    expect(avenir.week.plannedMinutes).toBe(0);
    expect(avenir.days.every((d) => d.future)).toBe(true);
  });

  it("objectifs du planning (v0.361) : à partir de la semaine affichée, heures max de la semaine, droits et audit", async () => {
    await savePlanningObjectives(A.ctx, est, "2026-12-02", {
      maxCostPct: "30",
      minProductivityHt: "",
      maxWeeklyHours: "40",
    });
    const r = await planningCostStrip(A.ctx, est, monday);
    expect(r).toMatchObject({ maxCostPct: "30.00", minProductivity: "60.00", maxWeeklyHours: "40.00" });
    expect(r.week).toMatchObject({ maxMinutes: 2400, overHours: true }); // 45 h planifiées > 40 h max
    const before = await planningCostStrip(A.ctx, est, "2026-11-23");
    expect(before).toMatchObject({ maxCostPct: "25.00", maxWeeklyHours: null }); // semaine passée inchangée
    const logs = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "planning.objectives")));
    expect(logs).toHaveLength(1);
    await expect(savePlanningObjectives(as("viewer"), est, monday, { maxCostPct: "20" })).rejects.toThrow(
      PermissionDeniedError,
    );
    await expect(savePlanningObjectives(B.ctx, est, monday, { maxCostPct: "20" })).rejects.toThrow(
      PermissionDeniedError,
    );
    await expect(savePlanningObjectives(A.ctx, est, monday, { maxCostPct: "120" })).rejects.toThrow(/100 %/);
    await expect(savePlanningObjectives(A.ctx, est, monday, { maxWeeklyHours: "abc" })).rejects.toThrow(/Heures max/);
  });

  it("objectifs v0.375 : coût max de la semaine en €, ventes de la semaine tapées dans le panneau", async () => {
    await savePlanningObjectives(A.ctx, est, monday, { maxWeeklyCost: "500" });
    let r = await planningCostStrip(A.ctx, est, monday);
    expect(r.maxWeeklyCost).toBe("500.00");
    expect(r.week.overCost).toBe(true); // 792,96 € > 500 €
    await savePlanningObjectives(A.ctx, est, monday, { weekSalesHt: "7 000" });
    r = await planningCostStrip(A.ctx, est, monday);
    expect(r.weekSalesInput).toBe("7000.00");
    expect(r.week.budget?.value).toBe("7000.00");
    expect(r.maxWeeklyCost).toBe("500.00"); // gardé
    await expect(savePlanningObjectives(A.ctx, est, monday, { maxWeeklyCost: "-3" })).rejects.toThrow(/Coût max/);
  });

  it("RH › Objectifs : objectifs en vigueur et historique, valables les semaines suivantes", async () => {
    const o = await planningObjectives(A.ctx, est, "2027-03-01");
    expect(o.current).toMatchObject({
      maxCostPct: "30.00",
      minProductivityHt: "60.00",
      maxWeeklyHours: "40.00",
      maxWeeklyCost: "500.00",
    });
    expect(o.history[0]!.effectiveFrom).toBe(monday);
    const avant = await planningObjectives(A.ctx, est, "2026-11-23");
    expect(avant.current).toMatchObject({ maxCostPct: "25.00", maxWeeklyCost: null });
    await expect(planningObjectives(B.ctx, est, monday)).rejects.toThrow(PermissionDeniedError);
  });

  it("objectifs au mois (v0.375) : période choisie, totaux du mois civil, heures max du mois", async () => {
    await savePlanningObjectives(A.ctx, est, monday, {
      objectivePeriod: "mois",
      maxMonthlyHours: "30",
      maxMonthlyCost: "100",
    });
    const r = await planningCostStrip(A.ctx, est, monday);
    expect(r).toMatchObject({
      objectivePeriod: "mois",
      maxMonthlyHours: "30.00",
      maxMonthlyCost: "100.00",
      maxWeeklyHours: "40.00",
    });
    const m = await planningMonthTotals(A.ctx, est, monday, { mode: "budget", today: "2026-12-12" });
    expect(m.month).toBe("2026-12"); // jeudi 3 décembre
    expect(m.cell.plannedMinutes).toBe(4 * 540); // du mardi 1er au vendredi 4 décembre (le lundi 30 novembre est hors du mois)
    expect(m.cell).toMatchObject({ maxMinutes: 1800, overHours: true, overCost: true });
    const o = await planningObjectives(A.ctx, est, "2026-12-12");
    expect(o.current.objectivePeriod).toBe("mois");
    await expect(savePlanningObjectives(A.ctx, est, monday, { objectivePeriod: "annee" as never })).rejects.toThrow();
  });

  it("CA visé (v0.408) : enregistré, coût horaire moyen chargé, sert de ventes budgétées sans CA tapé pour la semaine", async () => {
    await savePlanningObjectives(A.ctx, est, "2026-12-07", {
      targetWeeklySalesHt: "7 000",
      targetMonthlySalesHt: "30000",
      maxCostPct: "25",
    });
    const o = await planningObjectives(A.ctx, est, "2026-12-12");
    expect(o.current).toMatchObject({
      targetWeeklySalesHt: "7000.00",
      targetMonthlySalesHt: "30000.00",
      maxCostPct: "25.00",
    });
    expect(o.history[0]).toMatchObject({ effectiveFrom: "2026-12-07", targetWeeklySalesHt: "7000.00" });
    expect(o.rate).toEqual({ gross: "12.00", loaded: "16.80", contracts: 1 }); // 12 € brut × (1 + 40 %)
    const r = await planningCostStrip(A.ctx, est, "2026-12-07");
    expect(r.week.budget).toEqual({ value: "7000.00", source: "semaine" });
    expect((await planningObjectives(as("chef"), est, "2026-12-12")).rate).toBeNull(); // pas de salaire sans droit
    await expect(savePlanningObjectives(A.ctx, est, "2026-12-07", { targetWeeklySalesHt: "-5" })).rejects.toThrow(
      /CA visé/,
    );
  });

  it("C19-198 : un jour de fermeture n'attend aucune vente et ne prend rien aux autres jours", async () => {
    // Six semaines de ventes et une il y a un an, jamais le lundi ; le mardi 8 décembre est noté fermé.
    const days = [
      ...Array.from({ length: 7 }, (_, i) => Date.UTC(2025, 11, 1 + i)),
      ...Array.from({ length: 42 }, (_, i) => Date.UTC(2026, 9, 19 + i)),
    ]
      .map((t) => new Date(t).toISOString().slice(0, 10))
      .filter((d) => new Date(`${d}T00:00:00Z`).getUTCDay() !== 1);
    const sales = await importSalesFile(A.ctx, {
      establishmentId: other,
      fileName: "bistrot.csv",
      content: [
        "date;reference;categorie;montant_ttc;taux_tva;couverts",
        ...days.map((d) => `${d};T-${d};Cuisine;1100,00;10;20`),
      ].join("\n"),
      today: "2026-11-30",
    });
    expect(sales.ok).toBe(true);
    await db.insert(schema.reservationExceptions).values({
      organizationId: A.org.id,
      establishmentId: other,
      day: "2026-12-08",
      closed: true,
      createdBy: A.ctx.userId,
    });
    const shut = { value: "0.00", source: "ferme" };
    // Prévision ALTAIR : la semaine a un total, le lundi fermé ne la rend plus « Donnée manquante ».
    const own = await planningCostStrip(A.ctx, other, monday);
    expect(own.days[0]!.budget).toEqual(shut);
    expect(own.week.budget).toEqual({ value: "6000.00", source: "prevision" });
    // C07-197 : fermé le dimanche dans HACCP, ouvert le lundi : suivi tout de suite, sans attendre six semaines de ventes.
    await db
      .insert(schema.haccpDaySettings)
      .values({ organizationId: A.org.id, establishmentId: other, closedWeekdays: [6] });
    await setWeekBudget(A.ctx, other, monday, { salesForecastHt: "6000" });
    const changed = (await planningCostStrip(A.ctx, other, monday)).days.map((d) => d.budget);
    expect(changed[6]).toEqual(shut);
    expect(changed[0]).toMatchObject({ value: "1000.00", source: "semaine" });
    await setWeekBudget(A.ctx, other, monday, { salesForecastHt: "" });
    await db.delete(schema.haccpDaySettings);
    // Budget du mois, rôle sans la Finance : 26 000 € sur 26 jours d'ouverture (31 moins quatre lundis et le 8).
    await saveBudget(A.ctx, { establishmentId: other, month: "2026-12", revenueHt: "26000" });
    const chef = await planningCostStrip(as("chef"), other, "2026-12-07");
    expect(chef.days.map((d) => d.budget)).toEqual([
      shut,
      shut,
      ...Array.from({ length: 5 }, () => ({ value: "1000.00", source: "mois" })),
    ]);
    // Ventes de la semaine : réparties sur les seuls jours ouverts ; un jour fermé garde un montant tapé.
    await setWeekBudget(A.ctx, other, "2026-12-07", { salesForecastHt: "7000" });
    expect((await planningCostStrip(A.ctx, other, "2026-12-07")).days.map((d) => d.budget!.value)).toEqual([
      "0.00",
      "0.00",
      ...Array(5).fill("1400.00"),
    ]);
    await saveDayBudgets(A.ctx, other, "2026-12-07", { "2026-12-07": "2000" });
    const typed = await planningCostStrip(A.ctx, other, "2026-12-07");
    expect(typed.days.map((d) => d.budget!.value)).toEqual(["2000.00", "0.00", ...Array(5).fill("1000.00")]);
    expect(typed.week.budget!.value).toBe("7000.00");
  });

  it("C02-202 : un objectif retiré ne vaut plus à partir de cette semaine, les semaines d'avant le gardent", async () => {
    const retirer = (from: string, ...k: CaseObjectif[]) => savePlanningObjectives(A.ctx, est, from, {}, undefined, k);
    const avant = (await planningObjectives(A.ctx, est, "2027-02-01")).current;
    expect(avant).toMatchObject({
      maxWeeklyHours: "40.00",
      minProductivityHt: "60.00",
      targetMonthlySalesHt: "30000.00",
    });
    await retirer("2027-01-04", "maxWeeklyHours", "maxCostPct", "minProductivityHt", "targetWeeklySalesHt");
    await retirer("2027-01-04", "targetMonthlySalesHt"); // second retrait à la même date : le premier reste
    const o = await planningObjectives(A.ctx, est, "2027-02-01");
    expect(o.current).toEqual({
      ...avant,
      maxWeeklyHours: null,
      maxCostPct: null,
      minProductivityHt: null,
      targetWeeklySalesHt: null,
      targetMonthlySalesHt: null,
    });
    expect(o.history[0]).toMatchObject({ effectiveFrom: "2027-01-04", maxWeeklyHours: null });
    expect([...o.history[0]!.retires].sort()).toEqual([
      "maxCostPct",
      "maxWeeklyHours",
      "minProductivityHt",
      "targetMonthlySalesHt",
      "targetWeeklySalesHt",
    ]);
    // Panneau du planning : plus rien à partir de cette semaine, rien de changé la semaine d'avant.
    const apres = await planningCostStrip(A.ctx, est, "2027-01-04");
    expect(apres).toMatchObject({ maxWeeklyHours: null, maxCostPct: null, minProductivity: null });
    expect(apres.maxWeeklyCost).toBe(avant.maxWeeklyCost);
    expect(await planningCostStrip(A.ctx, est, "2026-12-28")).toMatchObject({ maxWeeklyHours: "40.00" });
    // Seuil d'alerte retiré : l'objectif du budget du mois reprend s'il existe, sinon aucun.
    expect((await laborAlertThresholds(A.ctx, [est], "2027-01-10")).has(est)).toBe(false);
    expect((await laborAlertThresholds(A.ctx, [est], "2027-01-03")).get(est)?.pct).toBe("25.00");
    // Fixé de nouveau, à la même date par la Finance ou plus tard dans le planning.
    await savePayrollParameters(A.ctx, { establishmentId: est, effectiveFrom: "2027-01-04", laborAlertPct: "28" });
    await savePlanningObjectives(A.ctx, est, "2027-01-11", { maxWeeklyHours: "35" }, undefined, ["maxWeeklyHours"]);
    expect((await planningObjectives(A.ctx, est, "2027-01-10")).current).toMatchObject({
      maxCostPct: "28.00",
      maxWeeklyHours: null,
      minProductivityHt: null,
    });
    expect((await planningObjectives(A.ctx, est, "2027-02-01")).current.maxWeeklyHours).toBe("35.00");
    await expect(
      savePlanningObjectives(as("viewer"), est, "2027-01-04", {}, undefined, ["maxWeeklyCost"]),
    ).rejects.toThrow(PermissionDeniedError);
  });
});
