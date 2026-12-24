import { describe, expect, it } from "vitest";
import {
  EMPLOYEE_FIELDS,
  SUPPLIER_FIELDS,
  parseFrDate,
  parseGender,
  parseSetupFile,
  personKey,
  restorePhoneZero,
  restorePostalZero,
} from "@/lib/imports/setup-files";
import { guessCourse } from "@/lib/services/account/setup-autofill";

const enc = (s: string) => new TextEncoder().encode(s);

describe("import en masse : lecture des fichiers", () => {
  it("reconnaît l'en-tête par ses libellés usuels, même après des lignes de titre, et ignore les colonnes inconnues", () => {
    const f = parseSetupFile(
      "paie.csv",
      enc(
        "Export paie novembre\n\nMatricule;Prénom;NOM;E-mail;Né(e) le;Service\n12;Léa;Martin;lea@exemple.fr;03/02/1995;Cuisine\n;;;;;\n13;Tom;Durand;;;\n",
      ),
      EMPLOYEE_FIELDS,
    );
    expect(f.headerLine).toBe(3);
    expect(f.columns).toMatchObject({ firstName: "Prénom", birthName: "NOM", email: "E-mail", team: "Service" });
    expect(f.rows).toEqual([
      {
        line: 4,
        values: expect.objectContaining({
          firstName: "Léa",
          birthName: "Martin",
          email: "lea@exemple.fr",
          team: "Cuisine",
        }),
      },
      { line: 6, values: expect.objectContaining({ firstName: "Tom", birthName: "Durand", email: "" }) },
    ]);
  });

  it("refuse un fichier sans les colonnes obligatoires", () => {
    expect(() => parseSetupFile("x.csv", enc("Société;Ville\nA;B\n"), EMPLOYEE_FIELDS)).toThrow(
      /« Prénom » et « Nom »/,
    );
    expect(
      parseSetupFile(
        "f.csv",
        enc("Raison sociale;SIRET;Délai de paiement\nPrimeur;73208290200006;30\n"),
        SUPPLIER_FIELDS,
      ).rows[0]!.values,
    ).toEqual({ name: "Primeur", siret: "73208290200006", paymentTermsDays: "30" });
  });

  it("zéros de tête perdus par Excel : téléphone et code postal complétés, le reste intact (C02-030)", () => {
    expect(restorePhoneZero("612345678")).toBe("0612345678");
    for (const v of ["06 12 34 56 78", "+33612345678", "12345678", ""]) expect(restorePhoneZero(v)).toBe(v);
    expect(restorePostalZero("1000")).toBe("01000");
    for (const v of ["75011", "", "SW1A", "123"]) expect(restorePostalZero(v)).toBe(v);
  });

  it("dates : JJ/MM/AAAA, ISO, numéro de série Excel ; date impossible refusée", () => {
    expect(parseFrDate("03/02/1995")).toBe("1995-02-03");
    expect(parseFrDate("1995-02-03")).toBe("1995-02-03");
    expect(parseFrDate("34733")).toBe("1995-02-03");
    expect(parseFrDate("")).toBeNull();
    expect(parseFrDate("31/02/2000")).toBeUndefined();
    expect(parseFrDate("bientôt")).toBeUndefined();
  });

  it("civilité, doublons sans accents ni casse, type de plat deviné", () => {
    expect([parseGender("Mme"), parseGender("Monsieur"), parseGender("H"), parseGender("?")]).toEqual([
      "F",
      "M",
      "M",
      null,
    ]);
    expect(personKey("Léa", "MARTIN")).toBe(personKey("lea", "Martin"));
    expect(guessCourse("Boissons", "Verre de vin")).toBe("boisson");
    expect(guessCourse(null, "Bière pression")).toBe("boisson");
    expect(guessCourse("Desserts", "Café gourmand")).toBe("dessert");
    expect(guessCourse("Cuisine", "Burger")).toBe("plat");
  });
});
