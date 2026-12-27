import { describe, expect, it } from "vitest";
import { personalTouch, reviewFeel } from "@/lib/reputation/personal-touch";

/** Tour 91 (C21-247) : 51 avis inventés, surtout en anglais, lus avec la réponse envoyée sans relecture. */
describe("réponses aux avis en anglais", () => {
  it("une crainte démentie n'est pas un reproche, un vrai reproche en reste un", () => {
    expect(reviewFeel("I was worried it would be noisy but it was lovely and quiet.", 5).regretted).toEqual([]);
    expect(reviewFeel("The room was too noisy.", 4).regretted).toEqual(["ambiance"]);
  });
  it("« quick bite » et « pause rapide » ne remercient pas pour la rapidité, « quick service » si", () => {
    expect(reviewFeel("OK for a quick bite.", 3).praised).toEqual([]);
    expect(reviewFeel("Pour une pause rapide ça passe.", 3).praised).toEqual([]);
    expect(reviewFeel("Quick service", 4).praised).toContain("attente");
  });
  it("jamais « the service and the prompt service »", () => {
    const touch = personalTouch({ rating: 3, text: "Service was quick, food was meh." }, "en");
    expect(touch).toContain("the prompt service");
    expect(touch).not.toContain("the service and");
  });
});
