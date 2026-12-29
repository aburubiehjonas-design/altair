import { parseCsvStatement } from "@/lib/bank/statement";
import { parseSalesCsv } from "@/lib/imports/sales-csv";
import { parseReviewsCsv } from "@/lib/reputation/rules";
import { openHistoryFile } from "@/lib/services/haccp/haccp-import-file";
import { describe, expect, it } from "vitest";
import { readTable } from "@/lib/imports/price-list";
import { readCatalogueFiles } from "@/lib/imports/supplier-file";
import { EMPLOYEE_FIELDS, parseSetupFile } from "@/lib/imports/setup-files";

const octets = (...lignes: string[]) => new TextEncoder().encode(lignes.join("\n"));

describe("fichiers d'ALTAIR déposés dans ses propres imports", () => {
  it("salariés de l'archive complète : titres reconnus, fiche archivée laissée de côté (C07-244)", () => {
    const { rows } = parseSetupFile(
      "salariés.csv",
      octets(
        "identifiant (id);équipe (team);prénom (first_name);nom de naissance (birth_name);téléphone (phone);archivage (archived_at)",
        "a1;Salle;Zoé;Partie;;2026-05-01 10:00:00+00",
        "a2;Cuisine;Maël;Élan;'+33612345678;",
      ),
      EMPLOYEE_FIELDS,
    );
    expect(rows).toEqual([
      { line: 3, values: { firstName: "Maël", birthName: "Élan", team: "Cuisine", phone: "+33612345678" } },
    ]);
  });

  it("fournisseurs de l'archive : adresse de commande, jours de livraison et montants (C07-244)", () => {
    const { suppliers } = readCatalogueFiles([
      {
        name: "fournisseurs.csv",
        bytes: octets(
          "identifiant (id);nom (name);e-mail (email);archivage (archived_at);minimum de commande HT (min_order_ht);frais de livraison fixes (delivery_fee_fixed);jours de livraison (delivery_days);e-mail de commande (order_email)",
          "f1;Marée & Fils;contact@maree.invalid;;150,0000;12,5000;{1,3};commandes@maree.invalid",
          "f2;Ancien;;2026-05-01 10:00:00+00;;;{};",
          "f3;Primeur;bonjour@primeur.invalid;;;;{};",
        ),
      },
    ]);
    expect(suppliers.map((s) => s.name)).toEqual(["Marée & Fils", "Primeur"]);
    expect(suppliers[0]).toMatchObject({
      orderEmails: ["commandes@maree.invalid"],
      minOrderHt: "150.00",
      deliveryFeeHt: "12.50",
      delivery: { deliveryDays: [1, 3], note: null },
    });
    expect(suppliers[1]!.orderEmails).toEqual(["bonjour@primeur.invalid"]);
    expect(suppliers[1]!.delivery).toBeUndefined();
  });

  it("l'apostrophe de nos exports est retirée, celle d'un vrai nom reste (C07-245)", () => {
    expect(readTable("a.csv", octets("'+33600000000;'-10 % midi;'t Hof;L'Office"))).toEqual([
      ["+33600000000", "-10 % midi", "'t Hof", "L'Office"],
    ]);
  });
});

describe("fichiers abîmés (C07-247)", () => {
  it("un guillemet jamais refermé est refusé avec sa ligne, au lieu d'avaler les suivantes", () => {
    expect(() => readTable("a.csv", octets("Nom;Prix", 'Poulet;"8,40', "Lardons;7,60"))).toThrow(
      /^Ligne 2 : un guillemet/,
    );
    expect(readTable("a.csv", octets('Tuyau 5" pouces;8'))).toEqual([['Tuyau 5" pouces', "8"]]);
  });

  it("même refus pour un relevé de banque, un historique HACCP, des ventes et des avis, en français", async () => {
    const banque = parseCsvStatement('Date;Libellé;Montant\n01/12/2026;"LOYER;-800\n02/12/2026;EDF;-90');
    expect(banque.rows).toEqual([]);
    expect(banque.errors).toEqual([{ line: 2, message: expect.stringMatching(/guillemet/) }]);
    await expect(openHistoryFile("a.csv", octets("Date;Frigo;T", '01/12/2026;"A;3', "02/12/2026;B;4"))).rejects.toThrow(
      /^Ligne 2 : un guillemet/,
    );
    const ventes = parseSalesCsv('date;reference;montant_ttc;taux_tva\n2026-12-01;"A;10;10\n2026-12-02;B;12;10');
    expect(ventes.errors[0]).toEqual({ line: 2, message: expect.stringMatching(/^Structure CSV : un guillemet/) });
    const avis = parseReviewsCsv('date;note;texte\n01/12/2026;5;"Super\n02/12/2026;1;Froid', "google", "2026-12-29");
    expect(avis.errors).toEqual([{ line: 2, message: expect.stringMatching(/guillemet/) }]);
    const courte = parseSalesCsv("date;reference;montant_ttc;taux_tva\n2026-12-01;A;10;10\n2026-12-02;B");
    expect(courte.errors[0]).toEqual({ line: 3, message: expect.stringMatching(/il manque des colonnes/) });
  });

  it("un classeur protégé par un mot de passe le dit", () => {
    const protege = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, ...new Array<number>(600).fill(0)]);
    expect(() => readTable("a.xlsx", protege)).toThrow(/mot de passe/);
    const chiffre = new Uint8Array([...protege, ...Buffer.from("EncryptedPackage", "utf16le")]);
    return expect(openHistoryFile("a.xlsx", chiffre)).rejects.toThrow(/mot de passe/);
  });
});
