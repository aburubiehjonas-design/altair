/** Les périodes écrites comme on les tape vite. Une abréviation ignorée donne un chiffre juste, mais pour d'autres jours. */
import { describe, expect, it } from "vitest";
import { nomReserve, nonCompris } from "@/lib/ialtair/precision";
import { lireQuestion } from "@/lib/ialtair/intentions";
import { lirePeriode } from "@/lib/ialtair/periode";
import { normaliser } from "@/lib/ialtair/texte";

const JEUDI = "2026-12-24";
const lue = (q: string, futur = false) => {
  const p = lirePeriode(lireQuestion(q).texte, JEUDI, futur)?.entiere;
  return p ? `${p.from} ${p.to}` : null;
};

describe("période abrégée", () => {
  it.each([
    ["CA nov", "2026-11-01 2026-11-30"],
    ["CA sept", "2026-09-01 2026-09-30"],
    ["CA fév.", "2026-02-01 2026-02-28"],
    ["CA nov 2025", "2025-11-01 2025-11-30"],
    ["CA oct 2025", "2025-10-01 2025-10-31"],
    ["CA 2025-11", "2025-11-01 2025-11-30"],
    ["CA janv 2026", "2026-01-01 2026-01-31"],
    ["CA 11/2025", "2025-11-01 2025-11-30"],
    ["CA 11/25", "2025-11-01 2025-11-30"],
    ["CA novembre 25", "2025-11-01 2025-11-30"],
    ["CA nov 25 vs nov 24", "2025-11-01 2025-11-30"],
    ["CA 8 nov 25", "2025-11-08 2025-11-08"],
    ["CA 25 novembre", "2026-11-25 2026-11-25"],
    ["CA S48", "2026-11-23 2026-11-29"],
    ["CA sem 48", "2026-11-23 2026-11-29"],
    ["CA S48 2025", "2025-11-24 2025-11-30"],
    ["CA S47 à S49", "2026-11-16 2026-12-06"],
    ["CA semaines 48 et 49", "2026-11-23 2026-12-06"],
    ["CA weekend dernier", "2026-12-19 2026-12-20"],
    ["CA we dernier", "2026-12-19 2026-12-20"],
    ["CA J-1", "2026-12-23 2026-12-23"],
    ["CA S-1", "2026-12-14 2026-12-20"],
    ["CA M-1", "2026-11-01 2026-11-30"],
    ["CA 2025-11-08", "2025-11-08 2025-11-08"],
    ["CA 08-11-2025", "2025-11-08 2025-11-08"],
    ["CA le 8.11", "2026-11-08 2026-11-08"],
    ["CA 2026-12-01 2026-12-15", "2026-12-01 2026-12-15"],
    ["CA 1/12 au 15/12", "2026-12-01 2026-12-15"],
    ["CA sept à nov", "2026-09-01 2026-11-30"],
    ["CA 3e trim 2025", "2025-07-01 2025-09-30"],
    ["résultat T3 25", "2025-07-01 2025-09-30"],
    ["CA été 25", "2025-06-21 2025-09-21"],
    ["CA mi-déc", "2026-12-11 2026-12-20"],
    ["CA sam dernier", "2026-12-19 2026-12-19"],
    ["CA lundi mardi", "2026-12-21 2026-12-22"],
    ["CA st valentin 2026", "2026-02-14 2026-02-14"],
    ["CA fête des mères 2025", "2025-05-25 2025-05-25"],
    // En 2023, le dernier dimanche de mai était la Pentecôte : la fête est passée au 4 juin.
    ["CA fête des mères 2023", "2023-06-04 2023-06-04"],
    ["CA fête des pères", "2026-06-21 2026-06-21"],
    ["prévi sam", "2026-12-19 2026-12-19"],
    ["CA par heure sam", "2026-12-19 2026-12-19"],
    ["qui ferme dim", "2026-12-20 2026-12-20"],
    ["CA YTD", "2026-01-01 2026-12-24"],
  ])("%s", (q, attendu) => expect(lue(q)).toBe(attendu));

  it.each([
    ["prévision semaine 2", "2027-01-11 2027-01-17"],
    ["réservations des 15 prochains jours", "2026-12-24 2027-01-07"],
    ["prévision des 2 prochaines semaines", "2026-12-24 2027-01-06"],
  ])("%s, à venir", (q, attendu) => expect(lue(q, true)).toBe(attendu));

  it.each([
    ["sept jours de repos", "sept jours de repos"],
    ["fruits de mer", "fruits de mer"],
    ["le boeuf à 24.12 € le kilo", "le boeuf a 24,12 € le kilo"],
    ["heures de Sam", "heures de sam"],
    ["combien d'heures travaille Sam", "combien d heures travaille sam"],
    ["ms nov", "masse salariale novembre"],
    ["temp frigo 2", "temperature frigo 2"],
    ["kombien g vendu dem", "combien j ai vendu demain"],
    ["combien d'heures a fait Sam", "combien d heures a fait sam"],
  ])("%s : ni un mois ni un jour", (q, attendu) => expect(normaliser(q)).toBe(attendu));

  it("se relit à l'identique", () => {
    for (const q of ["CA nov 25", "CA S48", "CA 2025-11-08", "CA we dernier", "CA T3 25"])
      expect(normaliser(normaliser(q))).toBe(normaliser(q));
  });
});

describe("mot que rien n'a reconnu", () => {
  it.each([
    ["CA zblorg", ["zblorg"]],
    ["CA 2k25", ["2k25"]],
    ["CA 24-25", ["24", "25"]],
  ])("%s", (q, mots) => expect(nonCompris(normaliser(q), "ca", false)).toEqual(mots));

  it.each([
    "mon chiffre d'affaires du mois",
    "combien j'ai encaissé hier soir",
    "CA HT et TTC de novembre",
    "export excel du CA",
  ])("%s : tout est compris", (q) => expect(nonCompris(lireQuestion(q).texte, "ca", true)).toEqual([]));
});

describe("nom d'une réservation", () => {
  it.each([
    ["réservation de Dupont", "dupont"],
    ["la table au nom de Mme Martin samedi", "martin"],
    ["réservations de ce soir", null],
    ["réservations de samedi soir", null],
    ["réservations pour 4 personnes demain", null],
    ["réservations du mois", null],
  ])("%s", (q, nom) => expect(nomReserve(normaliser(q))).toBe(nom));
});
