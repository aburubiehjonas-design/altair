import { describe, expect, it } from "vitest";
import { buildReplyDraft, keywordsFor } from "@/lib/reputation/rules";

describe("Réponses aux avis v0.287 : deux mots-clés par réponse positive", () => {
  const base = {
    establishment: "Le Soleil",
    signature: "L'équipe",
    tone: "chaleureux" as const,
    language: "fr" as const,
    forbiddenWords: [] as string[],
  };
  it("deux mots-clés différents, stables pour un même avis", () => {
    const kws = ["brasserie Paris", "terrasse Île de la Cité", "restaurant Paris 4e"];
    const r = { author: "Marie", text: "Top", rating: 5 };
    const a = keywordsFor(r, kws);
    expect(a).toHaveLength(2);
    expect(new Set(a).size).toBe(2);
    expect(keywordsFor({ ...r }, kws)).toEqual(a);
    expect(keywordsFor(r, ["seul"])).toEqual(["seul"]);
    expect(keywordsFor(r, [])).toEqual([]);
  });
  it("la réponse positive reprend les deux ; une négative aucun", () => {
    const pos = buildReplyDraft(
      { author: "Marie Dupont", text: "Très bon", rating: 5 },
      { ...base, action: "remercier", template: null, keywords: ["brasserie Paris", "terrasse"] },
    );
    expect(pos.text).toMatch(
      /Au plaisir de vous retrouver pour (brasserie Paris|terrasse), et à très vite pour (brasserie Paris|terrasse) !/,
    );
    const neg = buildReplyDraft(
      { author: "Luc", text: "Froid", rating: 1 },
      { ...base, action: "alerte", template: null, keywords: ["brasserie Paris", "terrasse"] },
    );
    expect(neg.text).not.toMatch(/brasserie Paris|terrasse/);
  });
});
