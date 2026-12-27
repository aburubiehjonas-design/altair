/** Accident à déclarer et visite de mi-carrière dans RH › À faire (C02-271, C02-272). Données fictives. */
import { describe, expect, it } from "vitest";
import { fromWatchItem } from "@/lib/home/todo";
import { accidentToReport } from "@/lib/team/accident-report";
import { midCareerVisitDue } from "@/lib/team/medical-visit";
import { watchItems, type WatchEmployee } from "@/lib/team/rh";
import { rhDeadlines } from "@/lib/team/rh-deadlines";

const abs = (kind: string, ...dates: string[]) => dates.map((date) => ({ date, kind, part: "journee" }));
const emp: WatchEmployee = {
  id: "e1",
  name: "Léa Fictive",
  position: null,
  contract: { kind: "cdi", startDate: "2020-01-01", endDate: null, trialEndDate: null },
  hiredOn: "2020-01-01",
  dpaeMissing: false,
  workPermitExpiry: null,
  medicalVisitDate: "2024-02-01",
  medicalVisitNextDue: null,
  pendingSignatures: 0,
  cpPrevBalance: null,
  bankYearEnd: null,
};
const items = (o: Partial<WatchEmployee>, today: string, sensitive = true) =>
  watchItems([{ ...emp, ...o }], today, { sensitive, yearEndBank: false });

describe("accident à déclarer", () => {
  // Vendredi 6 novembre 2026 ; 48 h sans le dimanche ni le 11 novembre.
  it("urgent deux jours ouvrables, puis rappelé une semaine", () => {
    const at = (today: string) => accidentToReport(abs("accident_travail", "2026-11-06", "2026-11-07"), today);
    expect(at("2026-11-05")).toBeNull();
    expect(at("2026-11-06")).toEqual({ from: "2026-11-06", urgent: true });
    expect(at("2026-11-09")?.urgent).toBe(true);
    expect(at("2026-11-10")?.urgent).toBe(false);
    expect(at("2026-11-13")).not.toBeNull();
    expect(at("2026-11-14")).toBeNull();
  });
  it("une prolongation n'est pas un nouvel accident ; la maladie n'est pas concernée", () => {
    const long = abs("accident_trajet", "2026-10-28", "2026-10-29", "2026-10-30", "2026-11-02", "2026-11-05");
    expect(accidentToReport(long, "2026-11-06")).toBeNull();
    expect(accidentToReport([...long, ...abs("accident_trajet", "2026-11-20")], "2026-11-20")?.from).toBe("2026-11-20");
    expect(accidentToReport(abs("maladie", "2026-11-06"), "2026-11-06")).toBeNull();
  });
  it("dit quoi faire ; le rappel sur téléphone ne nomme personne", () => {
    const list = items({ accident: { from: "2026-11-06", urgent: true } }, "2026-11-06");
    expect(list[0]).toMatchObject({ key: "accident-e1", severity: "rouge" });
    expect(fromWatchItem(list[0]!)).toMatchObject({
      detail: "Léa Fictive · arrêt depuis le 06/11 · sous 48 h, si ce n'est pas fait",
      action: "Déclarer",
    });
    expect(rhDeadlines(list, "2026-11-06").map((d) => d.text)).toEqual([
      "Un accident du travail ou de trajet est à déclarer sous 48 h",
    ]);
  });
});

describe("visite de mi-carrière", () => {
  const due = (birthDate: string | null, last: string | null = null, next: string | null = null) =>
    midCareerVisitDue({ birthDate, last, next }, "2026-11-06");
  it("l'année civile des 45 ans, avant ou après l'anniversaire", () => {
    expect(due("1981-01-02")).toBe(true);
    expect(due("1981-12-30")).toBe(true);
    expect(due("1980-12-31")).toBe(false);
    expect(due("1982-01-01")).toBe(false);
    expect(due(null)).toBe(false);
  });
  it("une visite faite ou prévue dans l'année suffit", () => {
    expect(due("1981-05-02", "2026-02-01")).toBe(false);
    expect(due("1981-05-02", "2024-02-01", "2026-12-10")).toBe(false);
    expect(due("1981-05-02", "2024-02-01", "2029-02-01")).toBe(true);
  });
  it("rappelée en bleu, une seule fois, et cachée sans le droit", () => {
    const today = "2026-11-06";
    expect(items({ midCareer: true }, today)).toMatchObject([{ key: "mi-carriere", severity: "bleu" }]);
    expect(items({ midCareer: true }, today, false)).toEqual([]);
    expect(items({ midCareer: true, medicalVisitNextDue: "2026-10-01" }, today).map((i) => i.key)).toEqual([
      "visites-retard",
    ]);
    expect(fromWatchItem(items({ midCareer: true }, today)[0]!).detail).toBe(
      "1 salarié (Léa Fictive) · avant le 31/12",
    );
  });
});
