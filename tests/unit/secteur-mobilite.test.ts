import { describe, expect, it } from "vitest";
import { deLaVille, secteurParDefaut } from "@/lib/team/secteur-mobilite";
import { cdiDoc } from "@/lib/team/templates";

// Audit 360° C07-105 : un CDI signé à Lyon annonçait une mobilité « à Paris et en petite couronne ». Données fictives.
describe("Secteur de mobilité par défaut d'un CDI", () => {
  it.each(["75", "92", "93", "94"])("%s : Paris et la petite couronne, comme avant", (d) =>
    expect(secteurParDefaut(d, "Montreuil")).toBe(
      "la commune de Paris et la petite couronne (Hauts-de-Seine, Seine-Saint-Denis et Val-de-Marne)",
    ),
  );
  it.each([
    ["69", "Lyon 2e", "la commune de Lyon et les communes limitrophes"],
    ["13", "Arles", "la commune d'Arles et les communes limitrophes"],
    ["76", "Le Havre", "la commune du Havre et les communes limitrophes"],
    ["91", "Les Ulis", "la commune des Ulis et les communes limitrophes"],
    ["17", "La Rochelle", "la commune de La Rochelle et les communes limitrophes"],
    [null, null, "la commune où se trouve l'établissement et les communes limitrophes"],
  ])("%s %s : %s", (d, ville, attendu) => expect(secteurParDefaut(d, ville)).toBe(attendu));
  it("une ville sans article prend « de »", () => expect(deLaVille("Nantes")).toBe("de Nantes"));
});

describe("Clause de mobilité dans le CDI", () => {
  const employeur = {
    companyName: "SAS Fictive",
    legalForm: "SAS",
    siren: null,
    siret: null,
    apeCode: null,
    establishmentName: "Bouchon Fictif",
    address: "1 rue Fictive, 69002 Lyon",
    city: "Lyon",
    representativeName: "Alex Fictif",
    representativeTitle: "Gérant",
    urssaf: "URSSAF Rhône-Alpes",
    pensionFund: null,
    healthInsurer: null,
    welfareFund: null,
    occupationalHealth: null,
  };
  type Args = Parameters<typeof cdiDoc>;
  const personne = { gender: null, firstName: "Léo", lastName: "Fictif", birthName: "Fictif" } as Args[1];
  const contrat = { kind: "cdi", position: "Serveur", startDate: "2026-12-01", weeklyHours: "39" } as Args[2];
  const texte = (mobilityArea: string | null, em = employeur as Args[0]) =>
    JSON.stringify(cdiDoc(em, personne, contrat, { team: "Salle", mobilityArea }, new Date("2026-12-25T10:00:00Z")));

  it("restaurant de Lyon : jamais Paris", () => {
    expect(texte(null)).toContain("la commune de Lyon et les communes limitrophes");
    expect(texte(null)).not.toContain("petite couronne");
  });
  it("le secteur saisi par le restaurant l'emporte", () => {
    const t = texte("le département du Rhône", { ...employeur, mobilityDefault: "autre" } as Args[0]);
    expect(t).toContain("soit le département du Rhône dans le respect");
  });
});
