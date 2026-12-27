import { describe, expect, it } from "vitest";
import { leavesOverCap, type LeaveDay } from "@/lib/team/leave-caps";
import { addDays } from "@/lib/team/planning";

// C02-242 : congés familiaux au-delà de la durée légale, signalés avant l'envoi du mois.
const days = (kind: string, from: string, n: number, part = "journee"): LeaveDay[] =>
  Array.from({ length: n }, (_, i) => ({ date: addDays(from, i), kind, part }));
const nov = (a: LeaveDay[]) => leavesOverCap(a, "2026-11-01", "2026-11-30");

describe("congés familiaux plus longs que la loi", () => {
  it("enfant malade : 3 jours par année civile, demi-journées comptées", () => {
    const three = [...days("enfant_malade", "2026-02-02", 2), ...days("enfant_malade", "2026-11-03", 1)];
    expect(nov(three)).toEqual([]);
    expect(nov([...three, ...days("enfant_malade", "2026-11-10", 1, "matin")])[0]).toMatch(
      /^3,5 jours de congé pour enfant malade cette année \(3 jours par an/,
    );
    // L'an dernier ne compte pas.
    expect(nov([...three, ...days("enfant_malade", "2025-12-10", 3)])).toEqual([]);
  });
  it("naissance 3 jours, paternité 25 jours calendaires", () => {
    expect(nov(days("conge_naissance", "2026-11-02", 3))).toEqual([]);
    expect(nov(days("conge_naissance", "2026-11-02", 4))).toHaveLength(1);
    expect(nov(days("conge_paternite", "2026-11-01", 25))).toEqual([]);
    expect(nov([...days("conge_paternite", "2026-08-01", 7), ...days("conge_paternite", "2026-11-02", 21)])[0]).toMatch(
      /^28 jours de congé de paternité \(25 jours, 32 pour des jumeaux/,
    );
  });
  it("rien ce mois-ci, ou un congé sans plafond : pas d'alerte", () => {
    expect(nov(days("conge_naissance", "2026-10-02", 6))).toEqual([]);
    expect(nov(days("conge_paye", "2026-11-02", 28))).toEqual([]);
  });
});
