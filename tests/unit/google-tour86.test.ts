import { describe, expect, it } from "vitest";
import { isShowableReview } from "@/lib/google-posts/rules";
import { outdatedFacts } from "@/lib/services/marketing/google-posts-brouillons";

const brunch = (eventEndTime: string | null, topicType = "EVENT") => ({
  facts: null,
  eventEndDate: "2027-03-14",
  eventEndTime,
  topicType,
});

/** Tour 86 : « Brunch jusqu'à 14 h » ne part plus à 18 h le jour même. */
describe("événement ou offre déjà finis (C21-240)", () => {
  it("l'heure de fin compte, à l'heure de Paris", () => {
    expect(outdatedFacts(brunch("14:00"), new Date("2027-03-14T12:59:00Z"))).toBe(false);
    expect(outdatedFacts(brunch("14:00"), new Date("2027-03-14T13:00:00Z"))).toBe(true);
    expect(outdatedFacts(brunch("14:00", "OFFER"), new Date("2027-03-14T17:00:00Z"))).toBe(true);
  });
  it("sans heure de fin, toute la journée reste valable", () => {
    expect(outdatedFacts(brunch(null), new Date("2027-03-14T22:00:00Z"))).toBe(false);
    expect(outdatedFacts(brunch(null), new Date("2027-03-14T23:30:00Z"))).toBe(true);
  });
  it("une actualité simple n'a pas d'heure de fin", () => {
    expect(outdatedFacts(brunch("14:00", "STANDARD"), new Date("2027-03-20T10:00:00Z"))).toBe(false);
  });
});

it("un geste déplacé raconté à 5 ★ n'est jamais cité dans une actualité (C21-236)", () => {
  expect(isShowableReview({ rating: 5, text: "Super soirée, un serveur a caressé ma sœur mais bon repas." })).toBe(
    false,
  );
  expect(isShowableReview({ rating: 5, text: "Un régal du début à la fin, équipe adorable, on reviendra !" })).toBe(
    true,
  );
});
