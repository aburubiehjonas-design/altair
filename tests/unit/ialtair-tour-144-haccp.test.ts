import { describe, expect, it } from "vitest";
import { enClair } from "@/lib/ialtair/cuisine-dictee";
import { registrePasse, suiteDuPasse } from "@/lib/ialtair/registres-passes";

/** Tour 144 : un registre relu sur un mois ou pour un seul nom, au lieu de l'état du jour ou des ventes. */
describe("registres HACCP relus, tour 144", () => {
  it.each([
    ["les nettoyages de la hotte en novembre", "nettoyages", "hotte"],
    ["les nettoyages du four a pizza", "nettoyages", "four a pizza"],
    ["le nettoyage de la hotte le mois dernier", "nettoyages", "hotte"],
    ["les etiquettes de tiramisu en novembre", "etiquettes", "tiramisu"],
    ["les refroidissements de blanquette", "refroidissements", "blanquette"],
    ["les ecarts de la chambre froide poissons en novembre", "ecarts", "chambre froide poissons"],
    ["les decongelations de saumon", "decongelations", "saumon"],
    ["les decongelations de novembre", "decongelations", null],
    ["qu est ce qu on a decongele le mois dernier", "decongelations", null],
    ["les controles d huile en novembre", "huiles", null],
    ["l huile a ete controlee en novembre", "huiles", null],
    ["les passages nuisibles de novembre", "nuisibles", null],
    ["combien de passages du deratiseur cette annee", "nuisibles", null],
  ])("%s", (question, quoi, nom) => {
    expect(registrePasse(question)).toEqual({ quoi, nom });
  });

  it.each([
    "le nettoyage de la hotte est fait",
    "les etiquettes de la semaine",
    "les etiquettes d allergenes",
    "le deratiseur passe quand",
    "quand changer l huile",
    "decongelations en cours",
    "les refroidissements de la semaine derniere",
    "les ecarts de prix",
    "les ecarts de caisse en novembre",
    "le nettoyage des vitres en novembre",
  ])("« %s » garde sa réponse", (question) => {
    expect(registrePasse(question)).toBeNull();
  });

  it.each([
    ["les analyses de novembre", "les analyses du labo de novembre"],
    ["les etiquettes de novembre", "les etiquettes faites en novembre"],
    ["les releves du congelateur bleu", "les temperatures du congelateur bleu"],
  ])("%s, en clair", (question, attendu) => {
    expect(enClair(question, true)).toBe(attendu);
    expect(enClair(attendu, true) ?? attendu).toBe(attendu);
  });

  it.each([
    ["et en octobre", "les controles d huile en novembre", "les controles d huile en octobre"],
    ["et le mois dernier", "les ecarts du frigo cuisine", "les ecarts de la frigo cuisine le mois dernier"],
    ["et de saumon", "les etiquettes de creme en novembre", "les etiquettes de la saumon en novembre"],
    ["et la chambre froide", "les ecarts du frigo cuisine", "les ecarts de la chambre froide"],
    ["et les ventes", "les controles d huile en novembre", null],
    ["merci", "les etiquettes de creme", null],
  ])("« %s » après « %s »", (question, avant, attendu) => {
    expect(suiteDuPasse(question, avant)).toBe(attendu);
  });
});
