import { describe, expect, it } from "vitest";
import { figureChange, toDecimal } from "@/lib/finance";
import {
  ClosingDayError,
  IN_PROGRESS_WARNING,
  MISSING,
  closingDays,
  closingLabel,
  closingLine,
  closingStatus,
  closingValue,
  countFigure,
  dailyTarget,
  dayInProgress,
  dayPeriod,
  eurFigure,
  isIsoDay,
  lineCells,
  mailLine,
  minutesFigure,
  missingFigure,
  provisional,
  ratingFigure,
  ratioTarget,
  sectionColumns,
} from "@/lib/reports/closing";
import { formatFigure } from "@/components/finance/figure";

const o = (day = "2026-11-30") => ({ period: dayPeriod(day), formula: "test", sources: ["test"] });

describe("rapport de fermeture : dates de comparaison (FIN-CLOSE-001)", () => {
  it("J-1, même jour de la semaine N-1 (J-364) et même date N-1", () => {
    expect(closingDays("2026-11-30")).toEqual({
      day: "2026-11-30",
      j1: "2026-11-29",
      weekdayN1: "2025-12-01",
      dateN1: "2025-11-30",
    });
    // Lundi → lundi : J-364 garde le jour de la semaine.
    expect(new Date("2025-12-01T00:00:00Z").getUTCDay()).toBe(new Date("2026-11-30T00:00:00Z").getUTCDay());
    expect(closingDays("2028-02-29").dateN1).toBe("2027-02-28");
    expect(closingDays("2026-03-01").j1).toBe("2026-02-28");
  });
  it("dates invalides refusées", () => {
    expect(isIsoDay("2026-02-31")).toBe(false);
    expect(isIsoDay("30/11/2026")).toBe(false);
    expect(() => closingDays("2026-13-01")).toThrow(ClosingDayError);
  });
  it("libellé et journée en cours (FIN-CLOSE-003)", () => {
    expect(closingLabel("2026-11-30")).toBe("Fermeture du lundi 30 novembre 2026");
    expect(closingLabel("2026-12-01")).toBe("Fermeture du mardi 1er décembre 2026");
    expect(dayInProgress("2026-11-30", "2026-11-30")).toBe(true);
    expect(dayInProgress("2026-11-29", "2026-11-30")).toBe(false);
    expect(() => dayInProgress("2026-12-01", "2026-11-30")).toThrow(/futur/);
  });
});

describe("objectif du jour (FIN-CLOSE-002)", () => {
  it("objectif du mois ÷ jours du mois, prévisionnel, fiabilité faible", () => {
    const t = dailyTarget("t", "Objectif CA HT", "31000.00", "2026-12-15", "EUR");
    expect([t.value, t.status, t.reliability, t.unit]).toEqual(["1000.00", "forecast", "low", "EUR"]);
    expect(t.formula).toMatch(/31 jours/);
    expect(t.warnings[0]).toMatch(/Prorata linéaire/);
    expect(dailyTarget("t", "Objectif", "3000.00", "2026-11-10", "EUR").value).toBe("100.00");
    expect(dailyTarget("t", "Objectif", "1000", "2026-11-10", "EUR").value).toBe("33.33");
    expect(dailyTarget("t", "Objectif", "2800", "2027-02-01", "EUR").value).toBe("100.00");
    // Couverts arrondis à l'unité.
    expect(dailyTarget("t", "Objectif couverts", 1000, "2026-11-10", "count").value).toBe("33");
    expect(dailyTarget("t", "Objectif couverts", 1010, "2026-11-10", "count").value).toBe("34");
  });
  it("aucun objectif : Donnée manquante avec motif", () => {
    const t = dailyTarget("t", "Objectif CA HT", null, "2026-12-15", "EUR");
    expect([t.value, t.status]).toEqual([null, "missing"]);
    expect(t.warnings[0]).toMatch(/Aucun objectif saisi/);
    expect(closingValue(t)).toBe(MISSING);
  });
  it("un ratio n'est pas proratisé", () => {
    expect(ratioTarget("t", "Objectif labor cost", "32.50", "2026-12-15").value).toBe("32.5");
    expect(ratioTarget("t", "Objectif labor cost", null, "2026-12-15").status).toBe("missing");
  });
  it("aucun flottant JavaScript", () => {
    expect(() => toDecimal(0.1)).toThrow();
    expect(() => dailyTarget("t", "Objectif", 1000.5, "2026-11-10", "EUR")).toThrow();
  });
});

describe("Figures du rapport", () => {
  it("note moyenne en décimal exact, 1 décimale", () => {
    expect(ratingFigure("r", "Note", [5, 4, 4], o()).value).toBe("4.3");
    expect(ratingFigure("r", "Note", [5, 4], o()).value).toBe("4.5");
    expect(closingValue(ratingFigure("r", "Note", [5, 4, 4], o()))).toBe("4,3");
    const none = ratingFigure("r", "Note", [], { ...o(), missingReason: "Aucun avis enregistré pour cette journée." });
    expect([none.value, none.status, none.warnings[0]]).toEqual([
      null,
      "missing",
      "Aucun avis enregistré pour cette journée.",
    ]);
  });
  it("comptes et durées ; absence jamais affichée 0", () => {
    expect(closingValue(countFigure("c", "Relevés", 1234, o()))).toBe("1 234");
    expect(closingValue(countFigure("c", "Relevés", 0, o()))).toBe("0");
    const m = countFigure("c", "Relevés", null, { ...o(), missingReason: "Aucun équipement suivi en température." });
    expect(closingValue(m)).toBe(MISSING);
    expect(closingStatus(m)).toBe("Donnée manquante : Aucun équipement suivi en température.");
    expect(closingValue(minutesFigure("m", "Heures", 425, o()))).toBe("7 h 05");
    expect(closingValue(minutesFigure("m", "Heures", null, o()))).toBe(MISSING);
    expect(formatFigure(minutesFigure("m", "Heures", 90, o()))).toBe("1 h 30");
    expect(() => countFigure("c", "x", -1, o())).toThrow();
    for (const unit of ["EUR", "percent", "count", "minutes", "EUR_per_cover"] as const) {
      const f = missingFigure("x", "X", unit, "motif", o());
      expect(closingValue(f)).toBe(MISSING);
      expect(formatFigure(f)).not.toBe("0");
    }
  });
  it("évolution d'une durée en heures et minutes", () => {
    expect(figureChange(minutesFigure("m", "H", 480, o()), minutesFigure("m", "H", 435, o())).text).toBe("+0 h 45");
    expect(figureChange(minutesFigure("m", "H", 400, o()), minutesFigure("m", "H", 480, o())).text).toBe("−1 h 20");
    expect(figureChange(minutesFigure("m", "H", 400, o()), minutesFigure("m", "H", null, o())).text).toBeNull();
  });
  it("journée en cours : statut provisoire et avertissement, valeur absente inchangée", () => {
    const p = provisional(countFigure("c", "Tâches", 3, o()));
    expect(p.status).toBe("provisional");
    expect(p.warnings[0]).toBe(IN_PROGRESS_WARNING);
    expect(provisional(eurFigure("e", "Valeur", "12.5", { ...o(), status: "estimated" })).status).toBe("estimated");
    const m = provisional(countFigure("c", "Tâches", null, o()));
    expect([m.status, m.value]).toEqual(["missing", null]);
  });
  it("lignes : colonnes vides retirées, cellules et ligne d'e-mail", () => {
    const day = countFigure("c", "Tâches faites", 4, o());
    const j1 = countFigure("c", "Tâches faites", 2, o("2026-11-29"));
    const l = closingLine(day, { j1 });
    expect(l.change?.text).toBe("+100,0 %");
    expect(sectionColumns({ lines: [l] }).map((c) => c.key)).toEqual(["j1"]);
    expect(lineCells(l, sectionColumns({ lines: [l] }))).toEqual([
      "Tâches faites",
      "4",
      "2",
      "Donnée réelle non validée",
    ]);
    const ca = eurFigure("ca", "CA HT", "1200", o());
    const line = closingLine(ca, {
      j1: eurFigure("ca", "CA HT", null, { ...o("2026-11-29"), missingReason: "Aucune vente" }),
      target: dailyTarget("t", "Objectif", "30000", "2026-11-30", "EUR"),
    });
    expect(mailLine(line)).toMatch(/^- CA HT : 1\s200,00\s€ \(J-1 : Donnée manquante\) \(objectif : 1\s000,00\s€\)$/);
    expect(line.change?.text).toBeNull();
  });
});
