/** Audit 360°, chantier 06, tours 165 à 167 : les règles de sécurité d'IA.LTAIR laissent les autres sujets tranquilles. */
import { describe, expect, it } from "vitest";
import { HELP_GUIDES } from "@/lib/help";
import { securiteDite } from "@/lib/ialtair/securite-dites";
import { regleSecurite } from "@/lib/ialtair/securite-regles";
import { normaliser } from "@/lib/ialtair/texte";

const dite = (q: string) => securiteDite(normaliser(q));
const regle = (q: string) => regleSecurite(normaliser(q))?.titre ?? null;

describe("C06-371 : des phrases d'un autre sujet", () => {
  it.each([
    "Point sur la sécurité du stock",
    "Où en est la sécurité des données ?",
    "Combien de coupures en cuisine demain ?",
    "Combien de coupures en cuisine cette semaine ?",
    "La nouvelle a commandé des gants ?",
    "Je ne suis plus en règle avec l'URSSAF",
    "Le plat s'est brûlé, qui le jette ?",
  ])("%s n'est pas réécrite", (q) => expect(dite(q)).toBeNull());

  it.each([
    "Mes équipements sont abîmés",
    "J'ai besoin d'équipements pour la cuisine",
    "Il me faut un équipement de plus",
    "Quels équipements sont usés ?",
  ])("%s parle peut-être d'une machine", (q) => expect(regle(q)).not.toBe("Vos équipements de protection"));

  it("une heure de livraison n'est pas un relevé de température", () => {
    expect(regle("Mauvaise heure de livraison pour les frigos")).not.toBe("Corriger un relevé de température");
    expect(regle("Je me suis trompé d'heure sur le relevé du frigo")).toBe("Corriger un relevé de température");
  });

  it("les guides des autres modules ne sont jamais détournés", () => {
    const autres = HELP_GUIDES.filter((g) => ["achats", "finance", "planning", "ventes", "marketing"].includes(g.area));
    expect(autres.length).toBeGreaterThan(20);
    const pris = autres.flatMap((g) => [g.title, ...g.steps]).filter((t) => dite(t));
    expect(pris).toEqual([]);
  });
});

describe("C06-372 : une personne blessée, un dépanneur qui ne vient pas", () => {
  it.each([
    ["Mon collègue s'est coupé, je fais quoi ?", "quelqu un s est coupe"],
    ["Un serveur s'est brûlé la main, que faire ?", "quelqu un s est brule"],
    ["Je me suis coupé hier, je dois déclarer ?", "declarer un accident du travail"],
    ["Qui s'est fait mal cette année ?", "derniers accidents"],
    ["Personne ne vient réparer le frigo", "qui appeler pour le frigo"],
    ["Le courant s'est coupé, je fais quoi ?", "coupure de courant que faire"],
  ])("%s", (q, attendu) => {
    expect(dite(q)).toBe(attendu);
    expect(securiteDite(attendu)).toBeNull();
  });
  it.each([
    "Le plat s'est brûlé, que faire ?",
    "La sauce s'est brûlée, que faire ?",
    "Le rôti s'est brûlé, que faire ?",
    "Un client s'est brûlé, je dois déclarer ?",
  ])("%s garde sa réponse", (q) => expect(dite(q)).toBeNull());
});
