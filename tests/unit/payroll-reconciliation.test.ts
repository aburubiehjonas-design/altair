import { describe, expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import { adjustmentDiff, hoursText, shiftGap } from "@/lib/team/emargement";
import { payrollCsv, payrollPdf, payrollTable, payrollXlsx, type PayrollMonthData } from "@/lib/team/payroll-export";
import { rankingWindows, timeLeft } from "@/lib/team/challenges";
import type { PayrollRow } from "@/lib/services/payroll";

describe("rapprochement prévu / réel (V2 §5)", () => {
  it("exemple du cahier des charges : prévu 11:00-23:00, réel 11:15-23:10", () => {
    const g = shiftGap({ start: "11:00", end: "23:00", breakMinutes: 30 }, { start: "11:15", end: "23:10", breakMinutes: 30 });
    expect(g).toEqual({ lateMin: 15, earlyArrivalMin: 0, earlyLeaveMin: 0, overrunMin: 10, grossMin: 715, breakMin: 30, netMin: 685, plannedNetMin: 690, deltaMin: -5 });
    expect(hoursText(g.grossMin)).toBe("11 h 55");
    expect(hoursText(-5)).toBe("-0 h 05");
  });
  it("fermeture après minuit, arrivée en avance et départ anticipé", () => {
    expect(shiftGap({ start: "18:00", end: "01:00", breakMinutes: 0 }, { start: "17:50", end: "00:30", breakMinutes: 0 }))
      .toMatchObject({ lateMin: 0, earlyArrivalMin: 10, earlyLeaveMin: 30, overrunMin: 0, grossMin: 400, deltaMin: -20 });
  });
  it("écarts à justifier par rapport à la référence", () => {
    const ref = { source: "pointage" as const, noShow: false, start: "11:15", end: "23:10", breakMinutes: 30 };
    expect(adjustmentDiff(ref, { noShow: false, start: "11:15", end: "23:10", breakMinutes: 30 })).toEqual([]);
    expect(adjustmentDiff(ref, { noShow: false, start: "11:00", end: "23:10", breakMinutes: 45 })).toEqual([
      { field: "start", oldValue: "11:15", newValue: "11:00" }, { field: "break", oldValue: "30", newValue: "45" }]);
    expect(adjustmentDiff(ref, { noShow: true, start: null, end: null, breakMinutes: null })).toEqual([{ field: "no_show", oldValue: "présent", newValue: "absent" }]);
  });
});

describe("challenges : fenêtres de classement et temps restant (V2 §12)", () => {
  it("jour, semaine (lundi), mois, bornés par le challenge", () => {
    expect(rankingWindows({ fromDay: "2026-11-25", toDay: "2026-12-31" }, "2026-12-03")).toEqual([
      { key: "jour", label: "Aujourd'hui", from: "2026-12-03", to: "2026-12-03" },
      { key: "semaine", label: "Cette semaine", from: "2026-11-30", to: "2026-12-03" },
      { key: "mois", label: "Ce mois-ci", from: "2026-12-01", to: "2026-12-03" },
    ]);
    expect(rankingWindows({ fromDay: "2026-12-02", toDay: "2026-12-31" }, "2026-12-03")[1]!.from).toBe("2026-12-02");
    expect(rankingWindows({ fromDay: "2026-12-10", toDay: "2026-12-31" }, "2026-12-03")).toEqual([]);
  });
  it("temps restant, fin incluse", () => {
    expect(timeLeft("2026-12-05", "2026-12-03")).toBe("3 jours restants");
    expect(timeLeft("2026-12-03", "2026-12-03")).toBe("Dernier jour");
    expect(timeLeft("2026-12-02", "2026-12-03")).toBe("Terminé");
  });
});

describe("document de fin de mois (CSV, Excel, PDF)", () => {
  const row: PayrollRow = {
    employee: { id: "e1", name: "Léa Exemple", team: "Salle" }, contract: { kind: "cdi", weeklyHours: "35.00" }, workedMin: 9600, plannedMin: 9450,
    days: { validated: 19, clock: 1, planned: 0 }, split: { complementary: 0, comp10: 0, comp25: 0, ot10: 240, ot20: 0, ot50: 0 },
    elsewhereMin: 0, elsewherePendingMin: 0, elsewhereHidden: false, meals: 12, noShows: 1, absences: { conge_paye: 2 }, pendingClock: 0,
    contractMin: 8400, contractMonthly: "151.67", late: { count: 2, minutes: 25 }, overrunMin: 40, breakMin: 600, corrections: 1,
    bonuses: [{ label: "Challenge desserts", amountGross: "50.00" }], anomalies: ["1 shift(s) passé(s) non validé(s)"],
  };
  const p: PayrollMonthData = { month: "2026-11", from: "2026-11-02", to: "2026-11-29", weeks: 4, rows: [row], absenceKinds: [{ code: "conge_paye", label: "Congé payé" }] };
  it("tableau : anciennes colonnes à leur place, nouvelles à la fin", () => {
    const t = payrollTable(p);
    expect(t.head.slice(0, 4)).toEqual(["Salarié", "Équipe", "Contrat", "Heures hebdo contrat"]);
    expect(t.head.slice(-10)).toEqual(["Heures contractuelles des semaines du mois", "Base mensualisée du contrat (heures)", "Retards (nombre)", "Retards (heures)", "Dépassements (heures)", "Pauses (heures)",
      "Corrections d'heures (shifts)", "Primes (brut, €)", "Détail des primes", "Anomalies non résolues"]);
    expect(t.rows[0]!.slice(-10)).toEqual(["140,00", "151,67", "2", "0,42", "0,67", "10,00", "1", "50,00", "Challenge desserts 50,00 €", "1 shift(s) passé(s) non validé(s)"]);
  });
  it("CSV, Excel et PDF générés", async () => {
    expect(payrollCsv(p)).toMatch(/^﻿Salarié;/);
    const files = unzipSync(payrollXlsx(p));
    expect(strFromU8(files["xl/worksheets/sheet1.xml"]!)).toContain("Anomalies non résolues");
    const pdf = await payrollPdf(p, { establishment: "Brasserie", generatedBy: "Test", generatedAt: new Date("2026-12-01T09:00:00Z") });
    expect(new TextDecoder().decode(pdf.slice(0, 5))).toBe("%PDF-");
  });
});
