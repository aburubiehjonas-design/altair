import { describe, expect, it } from "vitest";
import { SEND_TIMES, duePeriod, scheduleLabel, scheduleSchema } from "@/lib/services/reports";
import { periodLabel } from "@/lib/reports/period";

describe("rapports programmés : nom, heure, jours (v0.88)", () => {
  it("valeurs par défaut compatibles (nom, 07:00, PDF et notification)", () => {
    const v = scheduleSchema.parse({ frequency: "monthly", recipients: "a@example.com" });
    expect(v).toMatchObject({ name: "Rapport de gestion", sendTime: "07:00", weekdays: null, attachPdf: true, notifyInApp: true });
  });

  it("quotidien sans jour refusé ; jours ignorés hors quotidien ; doublons retirés", () => {
    expect(() => scheduleSchema.parse({ frequency: "daily", recipients: "a@example.com" })).toThrow(/au moins un jour/);
    expect(scheduleSchema.parse({ frequency: "daily", weekdays: ["5", "1", 1], recipients: "a@example.com" }).weekdays).toEqual([1, 5]);
    expect(scheduleSchema.parse({ frequency: "weekly", weekdays: [1, 2], recipients: "a@example.com" }).weekdays).toBeNull();
    expect(() => scheduleSchema.parse({ frequency: "daily", weekdays: [8], recipients: "a@example.com" })).toThrow(/Jour/);
  });

  it("heure : quart d'heure entre 05:00 et 22:45", () => {
    expect(SEND_TIMES[0]).toBe("05:00");
    expect(SEND_TIMES.at(-1)).toBe("22:45");
    expect(SEND_TIMES).toHaveLength(72);
    for (const t of ["04:45", "23:00", "07:10", "7:00"]) expect(() => scheduleSchema.parse({ frequency: "weekly", sendTime: t, recipients: "a@example.com" })).toThrow(/Heure/);
    expect(scheduleSchema.parse({ frequency: "weekly", sendTime: "18:30", recipients: "a@example.com" }).sendTime).toBe("18:30");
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
    expect(scheduleLabel({ name: "Point du matin", frequency: "daily", sendTime: "08:15", weekdays: [1, 2, 3, 4, 5] })).toBe("Point du matin · chaque jour choisi (veille) à 08:15 · lun. mar. mer. jeu. ven.");
    expect(scheduleLabel({ name: "Rapport de gestion", frequency: "weekly", sendTime: "07:00", weekdays: null })).toBe("Rapport de gestion · chaque lundi (semaine écoulée) à 07:00");
  });
});
