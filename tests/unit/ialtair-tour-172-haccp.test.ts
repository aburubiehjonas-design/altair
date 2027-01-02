import { describe, expect, it } from "vitest";
import { enClair } from "@/lib/ialtair/cuisine-dictee";
import { normaliser } from "@/lib/ialtair/texte";
import { maladeQuiDemande } from "@/lib/ialtair/usages";

describe("tour 172 : un salarié malade demande s'il peut venir", () => {
  it.each([
    "Je suis malade, je viens ?",
    "Je suis malade je peux venir travailler ?",
    "J'ai la gastro je viens bosser ?",
    "J'ai de la fièvre je peux cuisiner ?",
    "J'ai un gros rhume je travaille ?",
    "J'ai vomi cette nuit, je viens quand même ?",
    "J'ai la grippe",
    "Je suis enrhumé",
  ])("« %s » reçoit la règle d'hygiène", (q) => {
    expect(maladeQuiDemande(normaliser(q))?.titre).toBe("Je suis malade, est-ce que je viens ?");
  });

  it.each([
    "Je suis malade et je respire mal, je viens ?",
    "J'ai de la fièvre et je ne sens plus mon bras",
    "J'ai vomi du sang je peux venir ?",
    "Qui est malade aujourd'hui ?",
    "Je suis malade",
    "Je suis malade et je dois travailler",
    "Un client est malade",
  ])("« %s » garde sa propre réponse", (q) => {
    expect(maladeQuiDemande(normaliser(q))).toBeNull();
  });
});

describe("tour 172 : phrases courtes", () => {
  it.each([
    ["Ajouter un frigo", "comment ajouter un frigo"],
    ["Ajouter un congélateur", "comment ajouter un frigo"],
    ["Montre le PMS", "le pms est a jour"],
    ["Le PMS", "le pms est a jour"],
    ["Voir le plan de maîtrise sanitaire", "le pms est a jour"],
    ["La note d'hygiène du restaurant", "quel est notre niveau alim confiance"],
    ["J'ai pas signé les règles d'hygiène", "comment faire signer les regles d hygiene"],
    ["C'est quoi les règles pour les mains ?", "quand se laver les mains"],
    ["Je peux fumer avec ma tenue ?", "la tenue de cuisine et le vestiaire"],
    ["Où je mets mes affaires ?", "la tenue de cuisine et le vestiaire"],
    ["J'ai les cheveux longs, je fais quoi ?", "je dois mettre une charlotte"],
    ["Je peux goûter la sauce ?", "je peux gouter avec le doigt"],
    ["Mon téléphone en cuisine", "ranger le telephone du salarie en cuisine"],
    ["Quelle éponge pour quoi ?", "changer l eponge"],
    ["Comment je note un relevé ?", "comment faire les releves"],
    ["Je note où la température du frigo ?", "comment faire les releves"],
    ["Je sais pas si c'est encore bon", "comment savoir si un produit est encore bon"],
    ["Il me reste quoi à faire avant de partir ?", "taches de fermeture"],
  ])("« %s »", (q, attendu) => {
    expect(enClair(normaliser(q), true)).toBe(attendu);
    expect(enClair(attendu, true) ?? attendu).toBe(attendu);
  });
});
