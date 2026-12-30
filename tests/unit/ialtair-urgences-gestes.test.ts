import { describe, expect, it } from "vitest";
import { normaliser } from "@/lib/ialtair/texte";
import { dangerDit } from "@/lib/ialtair/urgences";

/** Une blessure passe avant ce que la personne faisait, et le liquide peut être dit en premier (relecture du 30/12). */
describe("IA.LTAIR, blessures dites avec un geste ou un liquide", () => {
  it.each([
    "je me suis brûlé en nettoyant la hotte",
    "je me suis brûlé en faisant le nettoyage de la hotte",
    "il s'est brûlé en vidant la friteuse",
    "une cliente a reçu de l'huile chaude",
    "le bébé a reçu le café sur lui",
    "l'huile bouillante s'est renversée sur le commis",
    "la marmite s'est renversée sur lui",
    "l'eau bouillante lui est tombée dessus",
    "la marmite d'eau bouillante est tombée sur la plongeuse",
    "la friteuse a débordé sur mon bras",
    "de l'eau chaude m'a giclé dessus",
    "l'huile de friture a giclé sur la serveuse",
    "le bouillon s'est renversé sur ses jambes",
  ])("une brûlure : %s", (question) => {
    expect(dangerDit(normaliser(question))?.titre).toBe("Une brûlure");
  });

  it.each([
    "je me suis coupé en nettoyant la trancheuse",
    "je me suis coupé en faisant le ménage",
    "je me suis coupé en coupant du pain",
  ])("une coupure : %s", (question) => {
    expect(dangerDit(normaliser(question))?.titre).toBe("Une coupure");
  });

  it.each([
    "elle est tombée en faisant le nettoyage de la hotte",
    "elle s'est blessée en sortant les poubelles",
    "le commis est tombé pendant le ménage",
    "Kevin s'est coupé en nettoyant la trancheuse",
    "un serveur a glissé en portant un plateau",
    "il est tombé en descendant à la cave",
    "il est tombé sur la tête en lavant le sol",
    "elle a glissé sur le carrelage en portant un plat",
    "le commis a glissé dans l'escalier en courant",
    "ma collègue s'est coincée en fermant la porte de la réserve",
  ])("une personne blessée : %s", (question) => {
    expect(dangerDit(normaliser(question))?.texte).toMatch(/le 15|le 18|le 112/);
  });

  it.each([
    "on est tombé à court de pain pendant le service",
    "je suis tombé sur une erreur en ouvrant la caisse",
    "j'ai glissé une remise en encaissant",
    "on est tombés d'accord pendant la réunion",
    "le serveur est tombé amoureux pendant la saison",
    "la sauce s'est renversée sur la nappe",
    "la machine s'est cassée en nettoyant",
    "le four est tombé en panne pendant le service",
    "le client a reçu un café froid",
    "on a reçu de l'huile hier",
    "j'ai reçu de l'eau chaude ce matin combien",
    "la cliente a reçu le café tiède",
    "je me suis trompé en faisant la caisse",
    "le chiffre est tombé pendant les vacances",
    "il est tombé malade pendant ses congés",
    "je me suis coupé les cheveux pendant la pause",
    "les ventes de café sont tombées pendant l'été",
    "il est tombé sur un avis négatif en lisant Google",
  ])("pas une blessure : %s", (question) => {
    expect(dangerDit(normaliser(question))).toBeNull();
  });
});
