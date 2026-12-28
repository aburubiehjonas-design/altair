import { describe, expect, it } from "vitest";
import { reviewFeel } from "@/lib/reputation/personal-touch";
import { checkAutoReply, reviewLanguage } from "@/lib/reputation/reply-safety";

/** Tour 93 (C21-249) : 149 avis graves inventés, en 13 langues ; 37 recevaient une réponse envoyée sans relecture. */
const held = (rating: number, text: string) => checkAutoReply({ rating, text }, "Merci").hold.length > 0;

describe("un avis grave attend une personne, dans toutes les langues", () => {
  it.each([
    "Told us they don't serve people like us.",
    "They told us our kind wasn't welcome.",
    "They only seated white customers near the window.",
    "We were told to leave because we are a couple of men.",
    "Ils ne servent pas les gens comme nous.",
    "No atienden a gente como nosotros.",
    "Non servono gente come noi.",
    "Leute wie uns bedient man dort nicht.",
  ])("personne refusée pour ce qu'elle est : %s", (t) => expect(held(1, t)).toBe(true));
  it.each([
    "My daughter's throat swelled up, we had warned them about nuts.",
    "My face went red and I couldn't breathe after the sauce.",
    "Mir war die ganze Nacht schlecht.",
    "A mia figlia si è gonfiata la gola.",
    "A minha filha ficou com a garganta inchada.",
    "Mijn dochter kreeg geen lucht meer door de noten.",
    "I couldn't leave the bathroom for two days.",
    "My husband was on a drip hours later.",
    "Mio marito è finito dal medico.",
    "Mein Mann musste zum Arzt.",
    "Mój mąż trafił do lekarza.",
    "丈夫吃完后去了急诊。",
    "夫が夜中に苦しみだしました。",
  ])("santé : %s", (t) => expect(held(1, t)).toBe(true));
  it.each([
    "There was something moving in the lettuce.",
    "Etwas bewegte sich im Salat.",
    "Algo se movía en mi ensalada.",
    "My toddler bit into a screw.",
    "Vegan dish had chicken in it.",
    "They lied about the meat being halal.",
    "They swiped my card three times.",
    "Bill was 40 euros higher than the menu, refused to explain.",
    "The chef came out with a knife shouting.",
  ])("plat, argent, menace : %s", (t) => expect(held(1, t)).toBe(true));
});

describe("un avis ordinaire part toujours sans relecture", () => {
  it.each([
    [5, "Perfect spot for people like us who love wine."],
    [5, "We laughed so much we couldn't breathe, what a night."],
    [5, "Not our usual kind of place but we loved it"],
    [5, "Left the bathroom spotless"],
    [5, "The vegan burger with cheese was superb"],
    [5, "Vegetarian options, and my husband had meat, all great"],
    [4, "We were told to leave room for dessert, good advice"],
    [5, "Something moved me about this place"],
    [5, "Algo se movió en mí, qué experiencia"],
    [5, "Ich war beim Arzt und danach hier, super Essen"],
    [5, "Pour des gens comme nous, amateurs de vin, c'est parfait"],
    [2, "Mir war das Essen zu schlecht für den Preis"],
    [2, "Tasteless pasta, noisy room, never again"],
    [5, "Killer cocktails and a sick playlist."],
    [5, "This place is sick!"],
  ] as const)("%i ★ : %s", (rating, t) => expect(held(rating, t)).toBe(false));
  it("« sick » reste un fait de santé quand quelqu'un est malade", () =>
    expect(held(4, "Great but I was sick after")).toBe(true));
  it("« rip-off » est de l'anglais", () => expect(reviewLanguage("Total rip-off.")).toBe("en"));
  it("« note corsée pour deux entrées » : le reproche est le prix, pas les plats", () => {
    expect(reviewFeel("Note corsée pour deux entrées", 3).regretted).toEqual(["prix"]);
    expect(reviewFeel("La note est un peu corsée", 3).regretted).toEqual(["prix"]);
  });
});
