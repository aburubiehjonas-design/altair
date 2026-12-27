import { describe, expect, it } from "vitest";
import { calculette } from "@/lib/ialtair/calculette";
import { normaliser } from "@/lib/ialtair/texte";
import { eventSchema } from "@/lib/services/finance/forecast-calendar";

describe("Tour 122 : milliers écrits avec un point, « k » ou « million »", () => {
  it.each([
    ["30.000 €", "30000 €"],
    ["1.250,50 €", "1250,50 €"],
    ["1.500.000 €", "1500000 €"],
    ["30,000 €", "30000 €"],
    ["30'000 €", "30000 €"],
    ["30k€", "30000 €"],
    ["2,5k€", "2500 €"],
    ["0,5 k€", "500 €"],
    ["12,3456 k€", "12345,6 €"],
    ["1,5 million d'euros", "1500000 euros"],
    ["30 mille euros", "30000 euros"],
  ])("« %s » se lit %s", (ecrit, lu) => {
    expect(normaliser(`crédit de ${ecrit}`)).toBe(`credit de ${lu}`);
  });

  it.each([
    ["12.50 €", "12,50 €"],
    ["1.250 kg de boeuf", "1,250 kg de boeuf"],
    ["12.500 €/kg", "12,500 € kg"],
    ["1.250 € le kilo", "1,250 € le kilo"],
    ["0.125 €", "0,125 €"],
    ["2 mille-feuilles", "2 mille feuilles"],
    ["2 kg", "2 kg"],
  ])("« %s » garde sa valeur", (ecrit, lu) => {
    expect(normaliser(ecrit)).toBe(lu);
  });

  it("calcule la mensualité, quelle que soit l'écriture du capital", () => {
    for (const q of [
      "crédit de 30.000 € sur 5 ans à 4 %",
      "crédit de 30k€ sur 5 ans à 4 %",
      "mensualité pour 30000€ sur 5 ans à 4%",
      "mensualité d'un prêt de 30 000 € 5 ans 4 %",
    ])
      expect(calculette(normaliser(q))?.texte, q).toMatch(/^552,50\s€ par mois/);
  });

  it("lit l'effet d'un évènement écrit « - 5 % »", () => {
    const lu = (impactPct: string) =>
      eventSchema.parse({ label: "Travaux", fromDay: "2026-12-28", toDay: "2026-12-29", impactPct }).impactPct;
    expect(lu("- 5 %")).toBe("-5");
    expect(lu("−5")).toBe("-5");
    expect(lu("+ 12,5 %")).toBe("12.5");
  });

  it.each([
    ["tva sur 150 € ttc à 20 %", "25,00 € de TVA dans 150,00 € TTC à 20 %."],
    ["150 € ttc à 20 % ça fait combien de tva", "25,00 € de TVA dans 150,00 € TTC à 20 %."],
    ["tva sur 100 € ht à 10 %", "10,00 € de TVA à ajouter à 100,00 € HT à 10 %."],
    ["ht de 22 € à 10 %", "22,00 € TTC font 20,00 € HT avec une TVA de 10 %."],
    ["22 € ttc à 10 % en ht", "22,00 € TTC font 20,00 € HT avec une TVA de 10 %."],
  ])("%s", (q, attendu) => {
    expect(calculette(normaliser(q))?.texte.replace(/[\u202f\u00a0]/g, " ")).toBe(attendu);
  });
});
