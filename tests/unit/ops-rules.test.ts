import { describe, expect, it } from "vitest";
import {
  addMonths,
  describeTaskRule,
  isLate,
  isoWeekday,
  repairVerdict,
  serviceDue,
  taskOccursOn,
} from "@/lib/ops/rules";

const rule = (o: Partial<Parameters<typeof taskOccursOn>[0]>) => ({
  frequency: "daily",
  weekdays: null,
  monthDay: null,
  onceDate: null,
  startsOn: "2026-11-01",
  ...o,
});

describe("tâches planifiées", () => {
  it("jours de la semaine ISO", () => {
    expect(isoWeekday("2026-11-30")).toBe(1);
    expect(isoWeekday("2026-12-06")).toBe(7);
  });
  it("fréquences, jamais avant la création", () => {
    expect(taskOccursOn(rule({}), "2026-10-31")).toBe(false);
    expect(taskOccursOn(rule({ frequency: "weekly", weekdays: [1, 4] }), "2026-12-03")).toBe(true);
    expect(taskOccursOn(rule({ frequency: "weekly", weekdays: [1, 4] }), "2026-12-02")).toBe(false);
    expect(taskOccursOn(rule({ frequency: "monthly", monthDay: 31 }), "2026-11-30")).toBe(true);
    expect(taskOccursOn(rule({ frequency: "monthly", monthDay: 31 }), "2027-02-28")).toBe(true);
    expect(taskOccursOn(rule({ frequency: "monthly", monthDay: 15 }), "2026-12-14")).toBe(false);
    expect(taskOccursOn(rule({ frequency: "once", onceDate: "2026-12-24" }), "2026-12-24")).toBe(true);
  });
  it("retard et description", () => {
    expect(isLate("09:30", "10:00")).toBe(true);
    expect(isLate("09:30", "09:30")).toBe(false);
    expect(isLate(null, "23:59")).toBe(false);
    expect(describeTaskRule({ frequency: "weekly", weekdays: [4, 1], monthDay: null, onceDate: null }, "10:00")).toBe(
      "Chaque lundi, jeudi avant 10 h 00",
    );
    expect(describeTaskRule({ frequency: "monthly", weekdays: null, monthDay: 1, onceDate: null })).toBe(
      "Le 1er de chaque mois",
    );
  });
});

describe("maintenance", () => {
  it("échéances d'entretien", () => {
    expect(addMonths("2026-08-31", 6)).toBe("2027-02-28");
    expect(addMonths("2026-01-10", 12)).toBe("2027-01-10");
    expect(serviceDue(null, "2026-12-01")).toBeNull();
    expect(serviceDue("2026-11-30", "2026-12-01")).toBe("overdue");
    expect(serviceDue("2026-12-31", "2026-12-01")).toBe("soon");
    expect(serviceDue("2027-03-01", "2026-12-01")).toBe("ok");
  });
});

describe("réparer ou remplacer", () => {
  it("part du prix d'achat en Decimal, seuil à 50 %, donnée manquante sinon", () => {
    expect(repairVerdict(null, "1000")).toBeNull();
    expect(repairVerdict("300", null)).toBeNull();
    expect(repairVerdict("300", "0")).toBeNull();
    expect(repairVerdict("499.99", "1000.00")).toEqual({ ratioPct: 50, replace: false });
    expect(repairVerdict("500", "1000")).toEqual({ ratioPct: 50, replace: true });
    expect(repairVerdict("0.10", "0.30")).toEqual({ ratioPct: 33, replace: false });
  });
});
