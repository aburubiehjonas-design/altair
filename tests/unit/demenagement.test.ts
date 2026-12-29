/** C06-392 : un déménagement, pas une correction de l'adresse. Adresses fictives. */
import { describe, expect, it } from "vitest";
import { aDemenage } from "@/lib/compliance/demenagement";

const lieu = (addressLine: string | null, postalCode: string | null = "75011", city: string | null = "Paris") => ({
  addressLine,
  postalCode,
  city,
});
describe("aDemenage", () => {
  it.each([
    ["autre rue", lieu("12 rue des Lilas"), lieu("3 avenue Zola", "75015")],
    ["adresse sur une seule ligne", lieu("12 rue des Lilas, 75011 Paris"), lieu("3 avenue Zola, 75011 Paris")],
    ["même nom de rue, autre ville", lieu("1 rue Victor Hugo"), lieu("8 rue Victor Hugo", "69002", "Lyon")],
  ])("%s : déménagé", (_, a, b) => expect(aDemenage(a, b)).toBe(true));
  it.each([
    ["faute de frappe", lieu("12 rue de Rivolli"), lieu("12 rue de Rivoli")],
    ["numéro corrigé", lieu("12 rue des Lilas"), lieu("12 bis, rue des Lilas")],
    ["abréviation", lieu("4 bd Voltaire"), lieu("4 boulevard Voltaire")],
    ["code postal corrigé", lieu("4 boulevard Voltaire", "75001"), lieu("4 boulevard Voltaire")],
    ["complément ajouté", lieu("4 boulevard Voltaire"), lieu("Bâtiment B, 4 boulevard Voltaire")],
    ["adresse vide", lieu(null), lieu("4 boulevard Voltaire")],
    ["adresse effacée", lieu("4 boulevard Voltaire"), lieu("")],
  ])("%s : pas un déménagement", (_, a, b) => expect(aDemenage(a, b)).toBe(false));
});
