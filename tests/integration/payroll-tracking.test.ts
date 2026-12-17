import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createShift, setWeekPublished, validateShift, weekPerformance } from "@/lib/services/team/planning";
import { addManualEvent } from "@/lib/services/team/clock";
import { importSalesFile } from "@/lib/services/finance/sales";
import { savePayrollParameters } from "@/lib/services/team/payroll-cost";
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
    // Projection : 321,09 + jeudi (105 × 1,1 × 1,4 = 161,70) = 482,79.
    expect(t.projection.value).toBe("482.79");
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

  it("planning : coût chargé estimé à côté du brut (K-038)", async () => {
    const p = await weekPerformance(A.ctx, est, "2026-11-02");
    expect(p.loaded.coefficient).toBe("40.00");
    expect(p.loaded.planned?.toFixed(2)).toBe("529.20");
    expect(p.loaded.real?.toFixed(2)).toBe("134.40"); // seul le lundi est validé
  });
});
