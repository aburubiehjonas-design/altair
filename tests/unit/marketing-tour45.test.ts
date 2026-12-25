import { describe, expect, it } from "vitest";
import { personalize } from "@/lib/marketing/rules";

describe("Prénom inconnu dans un message (appli MARKETING, tour 45)", () => {
  it("garde ce qui précède « Cher » et ne touche pas aux mots qui finissent pareil", () => {
    expect(personalize("Cher {prénom}, à bientôt", null)).toBe("Bonjour, à bientôt");
    expect(personalize("Bonsoir.\nChère {prénom}, à bientôt", null)).toBe("Bonsoir.\nBonjour, à bientôt");
    expect(personalize("(Dear {prénom})", null)).toBe("(Hello)");
    expect(personalize("Moins cher {prénom}", "Léa")).toBe("Moins cher Léa");
  });
});
