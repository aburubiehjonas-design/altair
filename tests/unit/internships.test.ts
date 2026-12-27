import { describe, expect, it } from "vitest";
import {
  hostWarnings,
  internshipWarnings,
  maxInterns,
  presenceHours,
  type Internship,
  type OtherInternship,
} from "@/lib/team/internships";

/** Stages (C02-256) : durée, gratification, nombre de stagiaires, délai entre deux stages. */
const stage = (startDate: string, endDate: string, x: Partial<Internship> = {}): Internship => ({
  startDate,
  endDate,
  weeklyHours: "35",
  hourlyRateGross: "4.50",
  monthlyGross: null,
  ...x,
});
const TODAY = "2026-05-01";

describe("durée et gratification d'un stage", () => {
  it("6 mois passent, un jour de plus non ; un long stage à temps partiel reste permis", () => {
    expect(presenceHours("2026-07-01", "2026-08-31", "35")).toBe(308);
    expect(internshipWarnings(stage("2026-01-01", "2026-06-30"), TODAY, true)).toEqual([]);
    expect(internshipWarnings(stage("2026-01-01", "2026-07-31"), TODAY, true)).toEqual([
      expect.stringMatching(/plus de 6 mois \(du 01\/01\/2026 au 31\/07\/2026\).*924 h/),
    ]);
    expect(internshipWarnings(stage("2026-01-01", "2026-09-30", { weeklyHours: "14" }), TODAY, true)).toEqual([]);
    expect(internshipWarnings(stage("2026-01-01", "2026-07-31", { weeklyHours: null }), TODAY, true)).toHaveLength(1);
  });
  it("gratification au-delà de 2 mois, au minimum de l'année", () => {
    const none = { hourlyRateGross: null };
    expect(internshipWarnings(stage("2026-07-01", "2026-08-31", none), TODAY, true)).toEqual([]);
    expect(internshipWarnings(stage("2026-07-01", "2026-09-30", none), TODAY, true)[0]).toMatch(
      /sans gratification notée.*309e heure.*4,50 € de l'heure/,
    );
    // Trois mois à 14 h par semaine : moins de 309 heures.
    expect(internshipWarnings(stage("2026-07-01", "2026-09-30", { ...none, weeklyHours: "14" }), TODAY, true)).toEqual(
      [],
    );
    expect(
      internshipWarnings(stage("2026-01-05", "2026-04-30", { hourlyRateGross: "4.3500" }), TODAY, true)[0],
    ).toMatch(/4,35 € de l'heure, sous le minimum de 4,50 €/);
    expect(internshipWarnings(stage("2025-01-06", "2025-04-30", { hourlyRateGross: "4.35" }), TODAY, true)).toEqual([]);
    expect(
      internshipWarnings(stage("2026-01-05", "2026-04-30", { ...none, monthlyGross: "660" }), TODAY, true),
    ).toEqual([]);
  });
  it("sans droit de lire les salaires, un montant masqué n'est pas une gratification absente", () => {
    expect(internshipWarnings(stage("2026-07-01", "2026-09-30", { hourlyRateGross: null }), TODAY, false)).toEqual([]);
  });
  it("année sans montant connu : l'obligation est dite, pas le montant", () => {
    const [w] = internshipWarnings(stage("2030-01-07", "2030-04-30", { hourlyRateGross: null }), TODAY, true);
    expect(w).toMatch(/309e heure de présence \(art\./);
  });
});

describe("accueil de plusieurs stagiaires", () => {
  const other = (employeeId: string, startDate: string, endDate: string, x: Partial<OtherInternship> = {}) => ({
    employeeId,
    startDate,
    endDate,
    position: "Commis",
    tutor: "Paul Martin",
    sameEstablishment: false,
    ...x,
  });
  const mine = {
    employeeId: "moi",
    startDate: "2026-03-01",
    endDate: "2026-05-31",
    position: "Serveur",
    tutor: "Anne Petit",
  };
  it("3 sous 20 salariés, puis 15 % arrondi au-dessus", () => {
    expect([1, 19, 20, 21, 45].map(maxInterns)).toEqual([3, 3, 3, 4, 7]);
  });
  it("compte les stagiaires présents le même jour, pas ceux qui se suivent", () => {
    const three = ["a", "b", "c"].map((id) => other(id, "2026-04-01", "2026-04-30"));
    expect(hostWarnings(mine, three, 8)[0]).toMatch(/^4 stagiaires en même temps.*3 au plus pour 8 salariés/);
    expect(hostWarnings(mine, three, 25)).toEqual([]);
    const oneByOne = [
      other("a", "2026-03-01", "2026-03-31"),
      other("b", "2026-04-01", "2026-04-30"),
      other("c", "2026-05-01", "2026-05-31"),
    ];
    expect(hostWarnings(mine, oneByOne, 8)).toEqual([]);
  });
  it("un tuteur suit 3 stagiaires au plus", () => {
    const busy = ["a", "b", "c"].map((id) => other(id, "2026-04-01", "2026-04-30", { tutor: "anne petit " }));
    expect(hostWarnings(mine, busy, 45)).toEqual([expect.stringMatching(/Anne Petit suit 4 stagiaires/)]);
  });
  it("attend le tiers du stage précédent sur le même poste du même établissement", () => {
    // 90 jours du 1er novembre au 29 janvier : 30 jours à attendre, donc pas avant le 1er mars.
    const prev = other("a", "2025-11-01", "2026-01-29", { position: "serveur", sameEstablishment: true });
    expect(hostWarnings(mine, [prev], 8)).toEqual([]);
    expect(hostWarnings({ ...mine, startDate: "2026-02-28" }, [prev], 8)[0]).toMatch(
      /29\/01\/2026 : 29 jours entre les deux, il en faut au moins 30/,
    );
    expect(hostWarnings({ ...mine, startDate: "2026-02-28" }, [{ ...prev, sameEstablishment: false }], 8)).toEqual([]);
  });
});
