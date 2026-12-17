import { describe, expect, it } from "vitest";
import { D } from "@/lib/finance";
import { minimumAdvice, rankOffers } from "@/lib/purchasing/best-supplier";
import { parseDirectorySearch } from "@/lib/structure/company-directory";
import { frenchVatFromSiren } from "@/lib/structure/identifiers";
import { sniffImage } from "@/lib/services/purchasing/supplier-directory";

describe("Chez qui commander (FIN-PURCH-012)", () => {
  const offers = [
    { supplierId: "a", normalized: new D("2.10"), delivery: "2026-12-08" },
    { supplierId: "b", normalized: new D("2.40"), delivery: "2026-12-07" },
    { supplierId: "c", normalized: null, delivery: "2026-12-06" },
    { supplierId: "d", normalized: new D("1.00"), delivery: null },
  ];
  it("le moins cher qui livre, la livraison la plus proche, l'écart de prix", () => {
    expect(rankOffers(offers)).toEqual({ cheapest: "a", earliest: "c", spread: new D("0.30") });
  });
  it("avec une date voulue, le moins cher qui livre à temps", () => {
    expect(rankOffers(offers, "2026-12-07").cheapest).toBe("b");
    expect(rankOffers(offers, "2026-12-01").cheapest).toBe("a"); // personne à temps : le moins cher qui livre
  });
  it("sans prix comparable", () => {
    expect(rankOffers([{ supplierId: "x", normalized: null, delivery: "2026-12-08" }])).toEqual({
      cheapest: null,
      earliest: "x",
      spread: null,
    });
  });
  it("minimum non atteint : propose de déplacer chez un fournisseur déjà au minimum, le moins coûteux d'abord", () => {
    const adv = minimumAdvice(
      [
        {
          itemId: "t",
          name: "Tomate",
          supplierId: "p",
          amountHt: new D("12"),
          alternatives: [{ supplierId: "g", amountHt: new D("10.5") }],
        },
        {
          itemId: "h",
          name: "Herbes",
          supplierId: "p",
          amountHt: new D("3"),
          alternatives: [
            { supplierId: "g", amountHt: new D("4") },
            { supplierId: "z", amountHt: new D("1") },
          ],
        },
        { itemId: "o", name: "Huile", supplierId: "g", amountHt: new D("120"), alternatives: [] },
      ],
      new Map([
        ["p", new D("50")],
        ["g", new D("100")],
      ]),
    );
    expect(adv).toEqual([
      {
        supplierId: "p",
        missing: new D("35"),
        moves: [
          { itemId: "t", name: "Tomate", to: "g", extraHt: new D("-1.5") },
          { itemId: "h", name: "Herbes", to: "g", extraHt: new D("1") },
        ],
      },
    ]);
    expect(
      minimumAdvice(
        [{ itemId: "o", name: "Huile", supplierId: "g", amountHt: new D("120"), alternatives: [] }],
        new Map([["g", new D("100")]]),
      ),
    ).toEqual([]);
  });
});

describe("Annuaire des entreprises : recherche par nom", () => {
  it("une suggestion par entreprise (siège, ou l'établissement du SIRET tapé), fermés en dernier", () => {
    const json = {
      results: [
        {
          siren: "111111111",
          nom_complet: "FERMEE SARL",
          siege: {
            siret: "11111111100011",
            adresse: "1 RUE A 75001 PARIS",
            code_postal: "75001",
            libelle_commune: "PARIS",
            etat_administratif: "F",
          },
        },
        {
          siren: "222222222",
          nom_complet: "OUVERTE SAS",
          siege: {
            siret: "22222222200012",
            numero_voie: "5",
            type_voie: "AVENUE",
            libelle_voie: "DU MARCHE",
            code_postal: "94150",
            libelle_commune: "RUNGIS",
            etat_administratif: "A",
            activite_principale: "46.31Z",
          },
          matching_etablissements: [
            { siret: "22222222200099", code_postal: "93200", libelle_commune: "SAINT-DENIS", etat_administratif: "A" },
          ],
        },
        { siren: "x", nom_complet: "SANS SIRET", siege: {} },
      ],
    };
    const r = parseDirectorySearch(json);
    expect(r.map((x) => [x.name, x.siret, x.closed])).toEqual([
      ["Ouverte Sas", "22222222200012", false],
      ["Fermee Sarl", "11111111100011", true],
    ]);
    expect(r[0]).toMatchObject({
      addressLine: "5 Avenue Du Marche",
      postalCode: "94150",
      city: "Rungis",
      apeCode: "46.31Z",
    });
    expect(r[1]!.addressLine).toBe("1 Rue A");
    expect(parseDirectorySearch(json, "22222222200099")[0]).toMatchObject({
      siret: "22222222200099",
      city: "Saint-Denis",
    });
    expect(parseDirectorySearch(null)).toEqual([]);
  });
  it("TVA intracommunautaire depuis le SIREN", () => {
    expect(frenchVatFromSiren("552 100 554")).toBe("FR96552100554");
    expect(frenchVatFromSiren("123")).toBeNull();
  });
  it("format d'image reconnu par sa signature", () => {
    expect(sniffImage(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0]))).toBe("image/jpeg");
    expect(sniffImage(new TextEncoder().encode("RIFF1234WEBPVP8 "))).toBe("image/webp");
    expect(sniffImage(new TextEncoder().encode("<svg>"))).toBeNull();
  });
});
