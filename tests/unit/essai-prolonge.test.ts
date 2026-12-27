import { describe, expect, it } from "vitest";
import { extendTrial, extensionText, protectedLeave } from "@/lib/team/trial-extension";
import { addDays } from "@/lib/team/planning";

const days = (from: string, n: number, kind = "maladie", part = "journee") =>
  Array.from({ length: n }, (_, i) => ({ date: addDays(from, i), kind, part }));
const end = (abs: ReturnType<typeof days>) => extendTrial("2026-12-01", "2027-01-31", abs);

describe("Fin d'essai repoussée par les absences (C02-239)", () => {
  it("absence au milieu de l'essai : autant de jours en plus", () => {
    expect(end(days("2026-12-10", 14))).toEqual({ end: "2027-02-14", days: 14 });
  });
  it("arrêt qui dépasse la fin : la semaine restante se fait au retour", () => {
    expect(end(days("2027-01-25", 14))).toEqual({ end: "2027-02-14", days: 14 });
  });
  it("les repos entre deux jours d'absence comptent, pas ceux d'après", () => {
    const abs = [...days("2026-12-10", 3), ...days("2026-12-13", 2, "repos_hebdo"), ...days("2026-12-15", 1)];
    expect(end(abs)?.days).toBe(6);
    expect(end([...days("2026-12-10", 3), ...days("2026-12-13", 2, "repos_hebdo")])?.days).toBe(3);
  });
  it("demi-journée, repos, récupération, absence d'avant ou d'après l'essai : rien", () => {
    expect(end(days("2026-12-10", 1, "maladie", "matin"))).toBeNull();
    expect(end(days("2026-12-10", 2, "repos_hebdo"))).toBeNull();
    expect(end(days("2026-12-10", 2, "recuperation"))).toBeNull();
    expect(end([...days("2026-11-20", 5), ...days("2027-02-01", 5)])).toBeNull();
  });
  it("texte et arrêt protégé (C02-240)", () => {
    expect(extensionText({ end: "2027-02-01", days: 1 })).toBe("repoussée au 01/02/2027 par 1 jour d'absence");
    const at = days("2027-01-05", 2, "accident_travail");
    expect([protectedLeave(at, "2027-01-06"), protectedLeave(at, "2027-01-07")]).toEqual([true, false]);
    expect(protectedLeave(days("2027-01-05", 2, "accident_trajet"), "2027-01-05")).toBe(false);
  });
});
