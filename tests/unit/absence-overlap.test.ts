import { describe, expect, it } from "vitest";
import { awayDuring, awayText, type AwaySpan } from "@/lib/team/absence-overlap";
import { absenceSpans } from "@/lib/team/planning";

const day = (employeeId: string, date: string, part = "journee"): AwaySpan => ({
  employeeId,
  name: employeeId,
  from: date,
  to: date,
  part,
  waiting: false,
});
const request = { employeeId: "Alex", startDate: "2027-02-08", endDate: "2027-02-14", part: "journee" };

describe("collègues absents pendant une demande (C02-169)", () => {
  it("regroupe les jours qui se suivent, limite aux dates demandées, demandes en attente à la fin", () => {
    const rows = awayDuring(request, [
      { employeeId: "Yanis", name: "Yanis", from: "2027-02-10", to: "2027-02-20", part: "journee", waiting: true },
      day("Lina", "2027-02-07"),
      day("Lina", "2027-02-08"),
      day("Lina", "2027-02-09"),
      day("Lina", "2027-02-12"),
      day("Alex", "2027-02-11"),
    ]);
    expect(rows).toEqual([
      { name: "Lina", from: "2027-02-08", to: "2027-02-09", waiting: false },
      { name: "Lina", from: "2027-02-12", to: "2027-02-12", waiting: false },
      { name: "Yanis", from: "2027-02-10", to: "2027-02-14", waiting: true },
    ]);
    expect(awayText(rows.slice(0, 2))).toBe("Lina du 08/02 au 09/02, Lina le 12/02");
  });
  it("deux demi-journées différentes ne se gênent pas ; matin et après-midi du même jour ne font qu'une ligne", () => {
    const half = { ...request, startDate: "2027-02-08", endDate: "2027-02-08", part: "matin" };
    expect(awayDuring(half, [day("Lina", "2027-02-08", "apres_midi")])).toEqual([]);
    expect(
      awayDuring(request, [day("Lina", "2027-02-08", "matin"), day("Lina", "2027-02-08", "apres_midi")]),
    ).toHaveLength(1);
  });
});

it("absences d'une semaine : une ligne par période, coupée au changement de motif", () => {
  const d = (date: string, kind = "conge_paye") => ({ date, kind, part: "journee" });
  expect(
    absenceSpans([d("2027-02-09"), d("2027-02-08"), d("2027-02-10", "maladie"), d("2027-02-12", "maladie")]),
  ).toEqual([
    { kind: "conge_paye", part: "journee", from: "2027-02-08", to: "2027-02-09" },
    { kind: "maladie", part: "journee", from: "2027-02-10", to: "2027-02-10" },
    { kind: "maladie", part: "journee", from: "2027-02-12", to: "2027-02-12" },
  ]);
});

it("grande équipe : six absences écrites, les autres comptées (C02-316)", () => {
  const rows = Array.from({ length: 9 }, (_, i) => ({
    name: `Fictif ${i}`,
    from: "2027-02-01",
    to: "2027-02-01",
    waiting: true,
  }));
  expect(awayText(rows)).toMatch(/Fictif 5 le 01\/02 et 3 autres absences$/);
  expect(awayText(rows.slice(0, 7))).toMatch(/Fictif 5 le 01\/02 et 1 autre absence$/);
  expect(awayText(rows.slice(0, 6))).not.toContain("autre");
});
