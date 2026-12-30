import { expect, it } from "vitest";
import { hoursMoved, sentLines } from "@/lib/team/paie-envoyee";

it("lignes du bulletin, sans les montants ni les colonnes vides", () => {
  const l = sentLines([
    { heures: "151,50 (dont 8,00 à venir)", comp10: "4,33", sup10: "", repas: "21", primes: "300,00 € (Noël)" },
  ]);
  expect(l.map((x) => [x.key, x.value])).toEqual([
    ["heures", "151,50 h"],
    ["comp10", "4,33 h"],
    ["repas", "21"],
  ]);
});
it("deux restaurants : les parts s'additionnent", () => {
  expect(sentLines([{ heures: "100,33" }, { heures: "51,17", repas: "3" }]).map((x) => x.value)).toEqual([
    "151,50 h",
    "3",
  ]);
});
it("un arrondi au centième n'est pas un changement, dix minutes oui", () => {
  expect(hoursMoved([{ heures: "100,33" }], 6020)).toBe(false);
  expect(hoursMoved([{ heures: "100,33" }], 6030)).toBe(true);
  expect(hoursMoved([], 6030)).toBe(false);
});
it("fériés travaillés et absences : une ligne chacun, avec les dates (tour 249)", () => {
  const l = sentLines([
    {
      heures: "151,50",
      injustifiees: "1",
      feries:
        "11/11 Armistice 7,00 (dont 1,00 après minuit) · 01/05 Fête du Travail 2,00 (après minuit, service du 30/04) · illisible",
      absences: "CP 7 j dont 6 décomptés (du 12/11 au 18/11) · Maladie 0,5 j (20/11 matin) · Ancien motif 1 j (21/11)",
    },
    { heures: "4,00", feries: "11/11 Armistice 4,00" },
  ]);
  expect(l.slice(1).map((x) => [x.label, x.value, x.note])).toEqual([
    ["Absences injustifiées", "1", undefined],
    ["Férié travaillé : Armistice", "7,00 h", "11/11, dont 1,00 h après minuit"],
    ["Férié travaillé : Fête du Travail", "2,00 h", "01/05, après minuit, service du 30/04"],
    ["Férié travaillé : Armistice", "4,00 h", "11/11"],
    ["Congé payé", "7 j", "du 12/11 au 18/11, 6 décomptés"],
    ["Arrêt maladie", "0,5 j", "20/11 matin"],
    ["Ancien motif", "1 j", "21/11"],
  ]);
  expect(new Set(l.map((x) => x.key)).size).toBe(l.length);
});
