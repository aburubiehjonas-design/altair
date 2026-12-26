import { describe, expect, it } from "vitest";
import { suppliersFromTable } from "@/lib/imports/supplier-file";

const table = (...lines: string[]) => lines.map((l) => l.split(";"));

describe("Liste des fournisseurs du terrain (C03-302)", () => {
  it("reconnaît les titres courants, le code postal collé à la ville et le SIRET abîmé par Excel", () => {
    const [f] = suppliersFromTable(
      table(
        "Carnet d'adresses;;;;;;",
        "Nom fournisseur;Mail commande;N° de téléphone;CP Ville;N° SIRET;Franco de port;Code client",
        "Maraîcher d'essai;<Commandes@essai.fr>;612345678;6000 Nice;1.2345678901234E13;150 €;C12",
      ),
    );
    expect(f).toMatchObject({
      name: "Maraîcher d'essai",
      orderEmails: ["commandes@essai.fr"],
      phone: "0612345678",
      postalCode: "06000",
      city: "Nice",
      siret: "12345678901234",
      minOrderHt: "150.00",
      customerRef: "C12",
    });
    expect(suppliersFromTable(table("Nom;SIRET", "Essai;1.23457E+13"))[0]!.siret).toBeNull();
  });
  it("un fournisseur sur plusieurs lignes n'est créé qu'une fois", () => {
    const all = suppliersFromTable(
      table(
        "Fournisseur;Email;Ville",
        "Essai;a@essai.fr;",
        "ESSAI;b@essai.fr;Paris",
        "Fournisseur;Email;Ville",
        "Autre;;",
      ),
    );
    expect(all.map((x) => [x.name, x.orderEmails, x.city])).toEqual([
      ["Essai", ["a@essai.fr", "b@essai.fr"], "Paris"],
      ["Autre", [], null],
    ]);
  });
});
