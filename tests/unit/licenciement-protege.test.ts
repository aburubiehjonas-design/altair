/** Protection contre le licenciement rappelée avant de terminer un contrat (C02-241). Données fictives. */
import { describe, expect, it } from "vitest";
import { DISMISSALS, dismissalProtection } from "@/lib/team/dismissal-protection";
import { addDays } from "@/lib/team/planning";

const TODAY = "2026-12-27";
const run = (from: string, n: number, kind: string, part = "journee") =>
  Array.from({ length: n }, (_, i) => ({ date: addDays(from, i), kind, part }));
const at = (...abs: ReturnType<typeof run>[]) => dismissalProtection(abs.flat(), TODAY);

describe("protection contre le licenciement", () => {
  it("accident du travail ou maladie professionnelle : pendant l'arrêt seulement", () => {
    expect(at(run("2026-12-20", 10, "accident_travail"))).toMatch(/interdit pendant l'arrêt, sauf faute grave/);
    expect(at(run("2026-12-20", 10, "maladie_pro"))).toMatch(/interdit/);
    expect(at(run("2026-12-10", 10, "accident_travail"))).toBeNull();
    expect(at(run("2026-12-20", 10, "maladie"))).toBeNull();
    expect(at(run("2026-12-20", 10, "accident_trajet"))).toBeNull();
  });
  it("maternité : congé, congés payés accolés, puis dix semaines", () => {
    expect(at(run("2026-12-01", 60, "conge_maternite"))).toMatch(/^Congé de maternité en cours/);
    const back = run("2026-08-20", 112, "conge_maternite"); // jusqu'au 09/12
    expect(at(back)).toContain("jusqu'au 17/02/2027");
    expect(at(back, run("2026-12-10", 2, "repos_hebdo"), run("2026-12-12", 20, "conge_paye"))).toMatch(
      /^Congés payés pris juste après/,
    );
    expect(at(back, run("2026-12-10", 6, "conge_paye"))).toContain("jusqu'au 23/02/2027");
    expect(at(run("2026-06-01", 112, "conge_maternite"))).toBeNull();
  });
  it("naissance et présence parentale ; le congé de paternité seul ne dit pas la date de naissance", () => {
    expect(at(run("2026-11-02", 3, "conge_naissance"))).toContain("jusqu'au 11/01/2027 environ");
    expect(at(run("2026-10-01", 3, "conge_naissance"))).toBeNull();
    expect(at(run("2026-12-01", 25, "conge_paternite"))).toBeNull();
    expect(at(run("2026-12-20", 5, "presence_parentale"))).toContain("présence parentale");
  });
  it("affichée avec un licenciement, pas avec une démission", () => {
    expect(
      ["licenciement", "faute_grave", "faute_lourde", "demission", "retraite"].filter((r) => DISMISSALS.has(r)),
    ).toEqual(["licenciement", "faute_grave", "faute_lourde"]);
  });
});
