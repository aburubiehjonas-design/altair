/** Les façons d'écrire une période. Une période mal lue donne un chiffre juste pour d'autres jours : personne ne le voit. */
import { describe, expect, it } from "vitest";
import { completerDates, lirePeriode } from "@/lib/ialtair/periode";
import { normaliser } from "@/lib/ialtair/texte";

const JEUDI = "2026-12-24";
const lue = (q: string, today = JEUDI, futur = false) => {
  const p = lirePeriode(normaliser(q), today, futur)?.entiere;
  return p ? `${p.from} ${p.to}` : null;
};

describe("période écrite en toutes lettres", () => {
  it.each([
    ["de septembre à novembre", "2026-09-01 2026-11-30"],
    ["entre janvier et mars", "2026-01-01 2026-03-31"],
    ["en juillet août", "2026-07-01 2026-08-31"],
    ["septembre octobre novembre", "2026-09-01 2026-11-30"],
    ["de mai à août 2025", "2025-05-01 2025-08-31"],
    ["de novembre 2025 à janvier 2026", "2025-11-01 2026-01-31"],
    ["de novembre à janvier", "2025-11-01 2026-01-31"],
    ["d'octobre à aujourd'hui", "2026-10-01 2026-12-24"],
    ["septembre jusqu'à maintenant", "2026-09-01 2026-12-24"],
    ["depuis la rentrée", "2026-09-01 2026-12-24"],
    ["depuis un mois", "2026-11-24 2026-12-24"],
    ["depuis 15 jours", "2026-12-09 2026-12-24"],
    ["depuis Noël dernier", "2025-12-25 2026-12-24"],
    ["depuis l'an dernier", "2025-01-01 2026-12-24"],
    ["depuis début novembre", "2026-11-01 2026-12-24"],
    ["jusqu'à fin novembre", "2026-01-01 2026-11-30"],
    ["la première semaine de décembre", "2026-12-01 2026-12-07"],
    ["la dernière semaine de novembre", "2026-11-24 2026-11-30"],
    ["la deuxième quinzaine de novembre", "2026-11-16 2026-11-30"],
    ["les 10 premiers jours de décembre", "2026-12-01 2026-12-10"],
    ["les trois premiers mois de l'année", "2026-01-01 2026-03-31"],
    ["le premier samedi de décembre", "2026-12-05 2026-12-05"],
    ["le dernier dimanche de novembre", "2026-11-29 2026-11-29"],
    ["début novembre", "2026-11-01 2026-11-10"],
    ["mi-novembre", "2026-11-11 2026-11-20"],
    ["fin novembre", "2026-11-21 2026-11-30"],
    ["cet été", "2026-06-21 2026-09-21"],
    ["l'hiver dernier", "2025-12-21 2026-03-19"],
    ["la semaine 48", "2026-11-23 2026-11-29"],
    ["semaine 1 2026", "2025-12-29 2026-01-04"],
    ["il y a deux semaines", "2026-12-07 2026-12-13"],
    ["il y a 3 jours", "2026-12-21 2026-12-21"],
    ["il y a un an", "2025-12-01 2025-12-31"],
    ["le même mois l'an dernier", "2025-12-01 2025-12-31"],
    ["le week-end du 12 décembre", "2026-12-12 2026-12-13"],
    ["les trois derniers samedis", "2026-12-05 2026-12-19"],
    ["du 1 au 15", "2026-12-01 2026-12-15"],
    ["de lundi 14 à vendredi 18 décembre", "2026-12-14 2026-12-18"],
    ["entre Noël et le jour de l'an", "2025-12-25 2026-01-01"],
    ["la semaine avant Noël l'an dernier", "2025-12-15 2025-12-21"],
    ["à Pâques", "2026-04-05 2026-04-05"],
    ["le pont de l'Ascension", "2026-05-14 2026-05-17"],
    ["en 24", "2024-01-01 2024-12-31"],
  ])("« %s »", (q, attendu) => {
    expect(lue(q)).toBe(attendu);
  });
  it("change d'année et de mois sans se tromper", () => {
    expect(lue("depuis un mois", "2026-03-31")).toBe("2026-02-28 2026-03-31");
    expect(lue("depuis 3 mois", "2026-01-15")).toBe("2025-10-15 2026-01-15");
    expect(lue("il y a un mois", "2026-01-15")).toBe("2025-12-01 2025-12-31");
    expect(lue("du 20 au 28", "2026-01-10")).toBe("2025-12-20 2025-12-28");
    expect(lue("semaine 52", "2026-01-10")).toBe("2025-12-22 2025-12-28");
    expect(lue("cet été", "2026-07-10")).toBe("2026-06-21 2026-09-21");
    expect(lue("l'été dernier", "2026-07-10")).toBe("2025-06-21 2025-09-21");
  });
  it("vers l'avenir pour une prévision", () => {
    expect(lue("de janvier à mars", JEUDI, true)).toBe("2027-01-01 2027-03-31");
    expect(lue("la première semaine de janvier", JEUDI, true)).toBe("2027-01-01 2027-01-07");
    expect(lue("fin janvier", JEUDI, true)).toBe("2027-01-01 2027-01-31");
    expect(lue("à Pâques", JEUDI, true)).toBe("2027-03-28 2027-03-28");
  });
  it("ne prend pas une durée ou un verbe pour une période", () => {
    expect(lue("le planning a été fait")).toBeNull();
    expect(lue("il y a 3 jours de repos")).not.toBe("2026-12-21 2026-12-21");
    expect(lue("depuis combien de temps")).toBeNull();
  });
  it("« le 24 et le 31 décembre 2025 » : les deux dates ont leur mois", () => {
    expect(completerDates("ca du 24 et du 31 decembre 2025")).toBe("ca du 24 decembre 2025 et le 31 decembre 2025");
    expect(completerDates("entre le 1er et le 10 decembre")).toBe("entre le 1er et le 10 decembre");
  });
});
