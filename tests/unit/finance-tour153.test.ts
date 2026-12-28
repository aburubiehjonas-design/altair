/** Audit 360°, chantier 19, tour 153 : questions d'argent relues (C19-399 à C19-401, CA19-249). */
import { describe, expect, it } from "vitest";
import { calculDemande } from "@/lib/ialtair/calculs";
import { relireRaccourci } from "@/lib/ialtair/raccourcis";
import { normaliser } from "@/lib/ialtair/texte";
import { usageDemande } from "@/lib/ialtair/usages";

const relire = (q: string) => relireRaccourci(normaliser(q));

describe("Questions d'argent relues", () => {
  it.each([
    "Si je baisse mon loyer de 500 €",
    "Si mon loyer baisse de 500 €",
    "Si j'économise 500 € par mois de charges",
    "Combien je gagne si mes charges baissent de 500 €",
  ])("une économie : « %s »", (q) => {
    expect(relire(q)).toBe("combien de ca pour financer une economie de 500 euros");
    expect(calculDemande(relire(q), "2026-12-24")).toMatchObject({ genre: "financer", montant: "500", economie: true });
  });
  it.each([
    "Si je baisse le café de 0,50 €",
    "Si je baisse mes charges de 10 %",
    "Si mon loyer augmente de 200 €",
    "Si je baisse mon loyer de 6000 € par an",
    "Si je baisse mon emprunt de 300 €",
  ])("pas une économie de charges par mois : « %s »", (q) => {
    expect(relire(q)).not.toContain("economie");
  });
  it.each([
    "Masse salariale idéale",
    "Combien devrait être ma masse salariale ?",
    "Quel est le bon pourcentage de masse salariale ?",
  ])("le repère du métier : « %s »", (q) => {
    expect(usageDemande(relire(q))?.titre).toBe("La part habituelle des salaires");
  });
  it("la masse salariale elle-même garde son chiffre", () => {
    expect(relire("Quelle est ma masse salariale ?")).not.toContain("normale");
  });
  it("les dates et le top sans « des » (CA19-249)", () => {
    expect(relire("La CFE est due quand ?")).toBe("quand payer la cfe");
    expect(relire("Top 10 charges de novembre")).toBe("les 10 plus grosses charges de novembre");
    expect(usageDemande(normaliser("Quand payer la taxe foncière ?"))?.titre).toBe("Date de la taxe foncière");
    expect(usageDemande(normaliser("Taxe d'apprentissage"))?.texte).toContain("0,44 %");
  });
});
