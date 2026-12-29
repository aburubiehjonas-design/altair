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
    ["deux saints", lieu("5 rue Saint-Denis"), lieu("5 rue Saint-Martin")],
    ["même prénom", lieu("5 avenue Jean Jaurès"), lieu("5 avenue Jean Moulin")],
    ["même prénom, autre rue", lieu("5 rue Victor Hugo"), lieu("9 rue Victor Basch")],
    ["deux généraux", lieu("5 rue du Général Leclerc"), lieu("5 rue du Gal de Gaulle")],
    ["même rue, autre numéro", lieu("12 rue des Lilas"), lieu("45 rue des Lilas")],
    ["même rue, plus loin", lieu("8, rue des Lilas"), lieu("120 bis rue des Lilas, 75011 Paris")],
    ["fêtes différentes", lieu("5 rue du 8 mai 1945"), lieu("5 rue du 4 septembre")],
  ])("%s : déménagé", (_, a, b) => expect(aDemenage(a, b)).toBe(true));
  it.each([
    ["faute de frappe", lieu("12 rue de Rivolli"), lieu("12 rue de Rivoli")],
    ["numéro corrigé", lieu("12 rue des Lilas"), lieu("12 bis, rue des Lilas")],
    ["abréviation", lieu("4 bd Voltaire"), lieu("4 boulevard Voltaire")],
    ["code postal corrigé", lieu("4 boulevard Voltaire", "75001"), lieu("4 boulevard Voltaire")],
    ["complément ajouté", lieu("4 boulevard Voltaire"), lieu("Bâtiment B, 4 boulevard Voltaire")],
    ["prénom ajouté", lieu("3 avenue Zola"), lieu("3 avenue Émile Zola")],
    ["saint abrégé", lieu("5 rue St Denis"), lieu("5 rue Saint-Denis")],
    ["général abrégé", lieu("5 rue du Général Leclerc"), lieu("5 rue du Gal Leclerc")],
    ["autre complément", lieu("Résidence Les Tilleuls, 4 bd Voltaire"), lieu("Centre Atlas, 4 boulevard Voltaire")],
    ["chiffres inversés", lieu("12 rue des Lilas"), lieu("21 rue des Lilas")],
    ["numéro ajouté", lieu("rue des Lilas"), lieu("45 rue des Lilas")],
    ["code postal ajouté", lieu("12 rue des Lilas"), lieu("12 rue des Lilas 75011 Paris")],
    ["type de voie oublié", lieu("12 Lilas"), lieu("12 rue des Lilas")],
    ["date dans le nom", lieu("5 rue du 8 mai 1945"), lieu("5 rue du 8 mai")],
    ["adresse vide", lieu(null), lieu("4 boulevard Voltaire")],
    ["adresse effacée", lieu("4 boulevard Voltaire"), lieu("")],
  ])("%s : pas un déménagement", (_, a, b) => expect(aDemenage(a, b)).toBe(false));
});
