import { describe, expect, it } from "vitest";
import { apologyInstead } from "@/lib/reputation/avis-grave";
import { buildReplyDraft } from "@/lib/reputation/rules";

/** Tour 83 : réponse préparée pour un avis à 4 ou 5 ★ qui raconte un fait grave. Avis inventés. */
const prepared = (rating: number, text: string, language: "fr" | "en" | "es" = "fr") => {
  const review = { rating, author: "Léa", text };
  return buildReplyDraft(
    review,
    apologyInstead(review, {
      establishment: "Le Zinc",
      signature: "L'équipe",
      action: "remercier" as const,
      template: "Quel plaisir de vous lire ! À très vite {motcle}." as string | null,
      keywords: ["terrasse"],
      tone: "chaleureux" as const,
      language,
      forbiddenWords: [],
    }),
  ).text;
};

describe("réponse proposée à relire (C21-234)", () => {
  it("fait grave à 5 ★ : des excuses, jamais le modèle joyeux ni un mot-clé", () => {
    const text = prepared(5, "Très bon. Ma fille a fait une réaction allergique dans la soirée.");
    expect(text).toMatch(/désolés/);
    expect(text).toMatch(/contactez-nous/);
    expect(text).not.toMatch(/plaisir|terrasse/i);
  });
  it("en anglais et en espagnol aussi", () => {
    expect(prepared(5, "Delicious. My bag was stolen during dinner.", "en")).toMatch(/sorry/);
    expect(prepared(4, "Muy rico. Mi bolso desapareció durante la cena.", "es")).toMatch(/lament|sentimos|disculp/i);
  });
  it("un compliment garde le modèle du restaurant", () => {
    expect(prepared(5, "Super repas, équipe attentive à mon allergie !")).toMatch(/^Quel plaisir de vous lire/);
  });
});
