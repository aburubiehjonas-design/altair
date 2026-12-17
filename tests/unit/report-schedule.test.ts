import { describe, expect, it } from "vitest";
import { SEND_TIMES, duePeriod, scheduleLabel, scheduleSchema } from "@/lib/services/steering/reports";
import { dailyOccurrence, isoWeekdayOf, periodLabel } from "@/lib/reports/period";

describe("rapports programmés : nom, heure, jours (v0.88)", () => {
  it("valeurs par défaut compatibles (nom, 07:00, PDF et notification)", () => {
    const v = scheduleSchema.parse({ frequency: "monthly", recipients: "a@example.com" });
    expect(v).toMatchObject({
      name: "Rapport de gestion",
      sendTime: "07:00",
      weekdays: null,
      attachPdf: true,
      notifyInApp: true,
    });
  });

  it("quotidien sans jour refusé ; jours ignorés hors quotidien ; doublons retirés", () => {
    expect(() => scheduleSchema.parse({ frequency: "daily", recipients: "a@example.com" })).toThrow(/au moins un jour/);
    expect(
      scheduleSchema.parse({ frequency: "daily", weekdays: ["5", "1", 1], recipients: "a@example.com" }).weekdays,
    ).toEqual([1, 5]);
    expect(
      scheduleSchema.parse({ frequency: "weekly", weekdays: [1, 2], recipients: "a@example.com" }).weekdays,
    ).toBeNull();
    expect(() => scheduleSchema.parse({ frequency: "daily", weekdays: [8], recipients: "a@example.com" })).toThrow(
      /Jour/,
    );
  });

  it("heure : quart d'heure entre 05:00 et 22:45", () => {
    expect(SEND_TIMES[0]).toBe("05:00");
    expect(SEND_TIMES.at(-1)).toBe("22:45");
    expect(SEND_TIMES).toHaveLength(72);
    for (const t of ["04:45", "23:00", "07:10", "7:00"])
      expect(() => scheduleSchema.parse({ frequency: "weekly", sendTime: t, recipients: "a@example.com" })).toThrow(
        /Heure/,
      );
    expect(scheduleSchema.parse({ frequency: "weekly", sendTime: "18:30", recipients: "a@example.com" }).sendTime).toBe(
      "18:30",
    );
    expect(() => scheduleSchema.parse({ frequency: "weekly", name: "x", recipients: "a@example.com" })).toThrow(/Nom/);
  });

  it("période due : la veille pour le quotidien, libellé d'un jour", () => {
    expect(duePeriod("daily", "2026-12-01")).toEqual({ from: "2026-11-30", to: "2026-11-30" });
    expect(duePeriod("daily", "2027-01-01")).toEqual({ from: "2026-12-31", to: "2026-12-31" });
    expect(duePeriod("monthly", "2026-12-01")).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(periodLabel({ from: "2026-11-30", to: "2026-11-30" })).toBe("le 30/11/2026");
    expect(periodLabel({ from: "2026-11-23", to: "2026-11-29" })).toBe("du 23/11/2026 au 29/11/2026");
  });

  it("libellé de la liste", () => {
    expect(
      scheduleLabel({ name: "Point du matin", frequency: "daily", sendTime: "08:15", weekdays: [1, 2, 3, 4, 5] }),
    ).toBe("Point du matin · chaque jour choisi (veille) à 08:15 · lun. mar. mer. jeu. ven.");
    expect(scheduleLabel({ name: "Rapport de gestion", frequency: "weekly", sendTime: "07:00", weekdays: null })).toBe(
      "Rapport de gestion · chaque lundi (semaine écoulée) à 07:00",
    );
  });
});

describe("rattrapage d'un rapport quotidien manqué (K-142, ADR-109)", () => {
  const ALL = [1, 2, 3, 4, 5, 6, 7];
  it("jour ISO calculé en UTC", () => {
    expect([isoWeekdayOf("2026-11-30"), isoWeekdayOf("2026-12-06"), isoWeekdayOf("2027-01-01")]).toEqual([1, 7, 5]);
  });
  it("jour coché, à partir de l'heure : envoi normal de la veille", () => {
    expect(dailyOccurrence("2026-12-09", "07:00", "07:00", ALL)).toEqual({
      occurrence: "2026-12-09",
      period: { from: "2026-12-08", to: "2026-12-08" },
      catchUp: false,
    });
  });
  it("avant l'heure : occurrence précédente en rattrapage", () => {
    expect(dailyOccurrence("2026-12-09", "05:00", "07:00", ALL)).toEqual({
      occurrence: "2026-12-08",
      period: { from: "2026-12-07", to: "2026-12-07" },
      catchUp: true,
    });
  });
  it("jour non coché : dernier jour coché (mercredi 02/12 et jeudi 03/12 cochés, lundi 07/12)", () => {
    expect(dailyOccurrence("2026-12-07", "09:00", "08:15", [3, 4])).toMatchObject({
      occurrence: "2026-12-03",
      period: { from: "2026-12-02", to: "2026-12-02" },
      catchUp: true,
    });
  });
  it("aucun jour coché dans les 7 derniers jours : rien", () => {
    expect(dailyOccurrence("2026-12-09", "05:00", "07:00", [])).toBeNull();
    expect(dailyOccurrence("2026-12-09", "05:00", "07:00", [3], 6)).toBeNull(); // mercredi précédent à 7 jours
    expect(dailyOccurrence("2026-12-09", "05:00", "07:00", [3])).toMatchObject({
      occurrence: "2026-12-02",
      catchUp: true,
    });
  });
  it("changement d'année", () => {
    expect(dailyOccurrence("2027-01-01", "06:00", "07:00", ALL)).toEqual({
      occurrence: "2026-12-31",
      period: { from: "2026-12-30", to: "2026-12-30" },
      catchUp: true,
    });
    expect(dailyOccurrence("2027-01-01", "07:30", "07:00", ALL)).toMatchObject({
      occurrence: "2027-01-01",
      period: { from: "2026-12-31", to: "2026-12-31" },
      catchUp: false,
    });
  });
});
