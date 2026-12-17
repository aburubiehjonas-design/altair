/** Fiche PDF d'un groupe du Club : lecture du menu, du tarif, de la TVA, des divers, des arrivées. Fiche fictive. */
import { describe, expect, it } from "vitest";
import { parseClubSheet, readClubSheet, sheetLines } from "@/lib/groups/club-pdf";
import { clubGroupSchema, vatSummary } from "@/lib/groups/club";
import { FICTIONAL_SHEET, fictionalSheetPdf } from "../fixtures/club-sheet";

const expected = {
  nationality: "BELGIQUE",
  menuTitle: "MENU 2 + KIR + CAFE",
  menu: "VELOUTE DE SAISON\nPOULET RÔTI - GRATIN\nTARTE DU JOUR\nKIR ET CAFE",
  pricePerPax: "32.00",
  vat10PerPax: "28.00",
  vat20PerPax: "4.00",
  childPax: 0,
  childFreePax: 0,
  childPrice: null,
  divers10: "10.00",
  divers20: null,
  billing: "FACTURE APRES PASSAGE",
  arrivals: [
    { pax: 20, arrival: "11:45", departure: "13:15" },
    { pax: 20, arrival: "12:30", departure: null },
  ],
};

describe("fiche PDF du Club", () => {
  it("lit les blocs à partir des positions des mots", () => {
    const s = parseClubSheet(sheetLines(FICTIONAL_SHEET));
    expect(s).toMatchObject(expected);
    expect(s!.info).toContain("Pain et carafes eau sont inclus !");
    expect(s!.info).not.toContain("INFOS");
    expect(s!.info).not.toContain("ARRIVEE");
  });

  it("lit un vrai fichier PDF de bout en bout", async () => {
    expect(await readClubSheet(await fictionalSheetPdf())).toMatchObject(expected);
  });

  it("refuse ce qui n'est pas une fiche du Club, sans erreur", async () => {
    expect(parseClubSheet(sheetLines([{ s: "Facture fournisseur", x: 10, y: 700 }]))).toBeNull();
    expect(await readClubSheet(new TextEncoder().encode("%PDF-1.4 abîmé"))).toBeNull();
  });

  it("recalcule la synthèse comptable (TTC par taux, HT, TVA) au centime", () => {
    const g = clubGroupSchema.parse({
      externalRef: "EX-9",
      day: "2027-01-19",
      time: "12:00",
      service: "dejeuner",
      state: "confirmee",
      pax: 37,
      freePax: 1,
      vat10PerPax: "35.50",
    });
    const v = vatSummary(g)!;
    expect([v.ttc10.toFixed(), v.ttc20.toFixed(), v.ht.toFixed(), v.vat.toFixed()]).toEqual([
      "1278.00",
      "0.00",
      "1161.82",
      "116.18",
    ]);
    const mixed = vatSummary({
      ...g,
      pax: 40,
      freePax: 2,
      vat10PerPax: "28.00",
      vat20PerPax: "4.00",
      divers10: "10.00",
    })!;
    expect([mixed.ttc10.toFixed(), mixed.ttc20.toFixed(), mixed.ht.toFixed()]).toEqual([
      "1074.00",
      "152.00",
      "1103.03",
    ]);
    expect(vatSummary({ ...g, vat10PerPax: null })).toBeNull();
  });
});
