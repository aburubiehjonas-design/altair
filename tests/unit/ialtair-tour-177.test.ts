/** IA.LTAIR : tour 177, comparer ses ventes. Règles pures : les chiffres viennent des mêmes calculs qu'avant. */
import { describe, expect, it } from "vitest";
import { relireSuite, type Avant } from "@/lib/ialtair/suites";
import { reposer } from "@/lib/ialtair/tournures";

const avant = (derniere: string, sujet: Avant["sujets"][number] = "ca"): Avant => ({
  sujets: [sujet],
  quand: "ce mois ci",
  derniere,
  question: derniere,
  produit: null,
});

describe("IA.LTAIR, tour 177 : questions relues", () => {
  it.each([
    ["est ce que mes week ends progressent", "ca du week end par rapport au week end precedent"],
    ["la moyenne des trois derniers mois", "moyenne mensuelle du ca des trois derniers mois"],
    ["le soir du 31 l an dernier", "ventes du soir le 31 decembre de l an dernier"],
    ["combien de fois j ai fait mieux que l an dernier ce mois ci", "les jours meilleurs que l an dernier"],
    ["classe mes mois du meilleur au pire", "ventes par mois"],
    ["mes samedis sont meilleurs qu avant", "ca des samedis ce mois ci par rapport au mois dernier"],
    ["combien par mois en moyenne cette annee", "ca moyen par mois cette annee"],
    ["ca de juin juillet et aout", "ca de juin a aout"],
    ["les cinq derniers samedis", "ca des cinq derniers samedis"],
    ["ca de ce matin", "ca d aujourd hui"],
  ])("%s : %s", (q, attendu) => expect(reposer(q)).toBe(attendu));

  it("ne réunit pas trois mois qui ne se suivent pas", () => {
    expect(reposer("ca de juin aout et octobre")).not.toContain(" a octobre");
  });

  it.each([
    ["combien de couverts un samedi en moyenne", "et en decembre", "couverts le samedi en decembre"],
    ["combien de couverts un vendredi soir en moyenne", "et en octobre", "couverts le vendredi soir en octobre"],
    [
      "combien de jours j ai depasse 9000 euros ce mois ci",
      "lesquels",
      "combien de jours j ai depasse 9000 euros ce mois ci",
    ],
    [
      "ca de la premiere semaine de decembre",
      "compare a la premiere de novembre",
      "ca de la premiere semaine de decembre par rapport a la premiere semaine de novembre",
    ],
    [
      "ca cumule depuis janvier",
      "il m en manque combien pour 2500000",
      "il me manque combien pour faire 2500000 cette annee",
    ],
    [
      "moyenne mensuelle du ca des trois derniers mois",
      "c est mieux que l an dernier",
      "ca des trois derniers mois par rapport a l an dernier",
    ],
    [
      "ca du troisieme trimestre",
      "par rapport au deuxieme",
      "ca du troisieme trimestre par rapport au deuxieme trimestre",
    ],
    ["ca des cinq derniers samedis", "la moyenne", "ca moyen des cinq derniers samedis"],
  ])("%s, puis %s", (d, q, attendu) => expect(relireSuite(q, avant(d))).toBe(attendu));
});
