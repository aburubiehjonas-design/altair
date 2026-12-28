import { describe, expect, it } from "vitest";
import { splitLeave } from "@/lib/team/leave-split";
import { addDays } from "@/lib/team/planning";

/** Tour 160 : bornes du fractionnement, comptées à la main sur le calendrier 2026-2027 (1er juin 2026 : un lundi). */
const jours = (du: string, au: string, kind = "conge_paye") => {
  const r = [];
  for (let d = du; d <= au; d = addDays(d, 1)) r.push({ date: d, kind, part: "journee" });
  return r;
};
type Jours = ReturnType<typeof jours>;
/** Trois jours en novembre 2026 (mardi à jeudi) : 1 jour en plus si l'été compte 12 jours ouvrables de suite. */
const HIVER = jours("2026-11-03", "2026-11-05");
const calcul = (absences: Jours, today = "2026-12-15", adjustments: { date: string; reason: string }[] = []) =>
  splitLeave({
    absences,
    today,
    unit: "ouvrables",
    adjustments: adjustments.map((a) => ({ ...a, counter: "cp_n", amount: "1" })),
  });
const ete = (...absences: Jours[]) => calcul([...absences.flat(), ...HIVER])?.extra ?? null;

describe("été : 12 jours ouvrables de suite", () => {
  const deuxSemaines = [...jours("2026-06-01", "2026-06-05"), ...jours("2026-06-08", "2026-06-12")];
  it("le samedi de repos ou férié qui suit fait le douzième jour, pas un autre motif", () => {
    expect(ete(deuxSemaines)).toBeNull();
    expect(ete(deuxSemaines, jours("2026-06-13", "2026-06-13", "repos_hebdo"))).toBe(1);
    expect(ete(deuxSemaines, jours("2026-06-13", "2026-06-13", "ferie"))).toBe(1);
    expect(ete(deuxSemaines, jours("2026-06-13", "2026-06-13", "maladie"))).toBeNull();
  });
  it("un repos ajoute son seul jour : 10 jours et un vendredi de repos font 11", () => {
    const dix = [...jours("2026-06-01", "2026-06-05"), ...jours("2026-06-08", "2026-06-11")];
    expect(ete(dix, jours("2026-06-12", "2026-06-12", "repos_hebdo"))).toBeNull();
  });
  it("trois jours de coupure gardent un seul congé, quatre en font deux", () => {
    const premiers = jours("2026-06-01", "2026-06-05");
    expect(ete(premiers, jours("2026-06-08", "2026-06-13"))).toBe(1);
    expect(ete(premiers, jours("2026-06-09", "2026-06-13"))).toBeNull();
  });
  it("un jour isolé avant ne raccourcit pas le long congé", () => {
    expect(ete(jours("2026-05-04", "2026-05-04"), jours("2026-06-01", "2026-06-13"))).toBe(1);
  });
  it("du 1er mai au 31 octobre inclus, repos du 31 compris", () => {
    expect(ete(jours("2026-05-01", "2026-05-14"))).toBe(1);
    expect(ete(jours("2026-10-19", "2026-10-31"))).toBe(1);
    expect(ete(jours("2026-10-19", "2026-10-30"), jours("2026-10-31", "2026-10-31", "repos_hebdo"))).toBe(1);
  });
});

describe("hiver : congé principal restant", () => {
  const LONG_2026 = jours("2026-06-01", "2026-06-13");
  it("du 1er novembre au 30 avril inclus, pas après", () => {
    expect(calcul([...LONG_2026, ...jours("2027-04-28", "2027-04-30")])?.winter).toBe("3.00");
    expect(calcul([...LONG_2026, ...jours("2027-05-03", "2027-05-07")], "2027-06-15")).toBeNull();
    // 1er novembre 2027 : un lundi.
    const long2027 = jours("2027-06-07", "2027-06-19");
    expect(calcul([...long2027, ...jours("2027-11-01", "2027-11-03")], "2027-12-15")?.winter).toBe("3.00");
  });
  it("21 jours pris l'été, 1er mai et 31 octobre compris : 3 jours du congé principal restent, pas 4", () => {
    const vingtEtUn = [...jours("2026-05-01", "2026-05-23"), ...jours("2026-10-31", "2026-10-31")];
    expect(calcul([...vingtEtUn, ...jours("2026-11-03", "2026-11-06")])).toMatchObject({ extra: 1, winter: "3.00" });
  });
  it("jours déjà ajoutés : seulement une reprise « fractionnement » de novembre à octobre", () => {
    const avec = (date: string, reason = "Fractionnement") =>
      calcul([...LONG_2026, ...HIVER], "2026-12-15", [{ date, reason }]);
    expect(avec("2026-11-01")).toBeNull();
    expect(avec("2027-10-31")).toBeNull();
    for (const date of ["2025-12-10", "2026-10-31", "2027-11-01", "2027-12-01"]) expect(avec(date)?.extra).toBe(1);
    expect(avec("2026-12-01", "Erreur de reprise")?.extra).toBe(1);
  });
});
