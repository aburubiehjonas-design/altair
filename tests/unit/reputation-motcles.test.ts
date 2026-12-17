import { describe, expect, it } from "vitest";
import {
  ReputationPolicyError,
  buildReplyDraft,
  keywordFor,
  parseKeywords,
  parsePolicyInput,
  resolvePolicy,
} from "@/lib/reputation/rules";

describe("Google v0.280 : mots-clés par note dans les réponses aux avis", () => {
  const base = {
    establishment: "Le Bistrot",
    signature: "L'équipe",
    tone: "chaleureux" as const,
    language: "fr" as const,
    forbiddenWords: [] as string[],
  };
  it("saisie : virgules ou lignes, doublons retirés, 5 au plus, 40 caractères, mots interdits refusés", () => {
    expect(parseKeywords("brunch à Paris, terrasse ; Terrasse\ncocktails")).toEqual([
      "brunch à Paris",
      "terrasse",
      "cocktails",
    ]);
    expect(() => parseKeywords("a,b,c,d,e,f")).toThrow(ReputationPolicyError);
    expect(() => parseKeywords("x".repeat(41))).toThrow(/trop long/);
    expect(() =>
      parsePolicyInput({
        establishmentId: null,
        levels: { "5": { action: "remercier", keywords: "brunch, gratuit" } },
        forbiddenWords: "gratuit",
      }),
    ).toThrow(/mot interdit/);
    expect(() =>
      parsePolicyInput({ establishmentId: null, levels: { "5": { action: "", keywords: "brunch" } } }),
    ).toThrow(/choisissez une action/);
    expect(
      parsePolicyInput({
        establishmentId: null,
        levels: { "5": { action: "remercier", keywords: "brunch, terrasse" } },
      }).levels["5"],
    ).toEqual({ action: "remercier", template: null, keywords: ["brunch", "terrasse"] });
  });
  it("un mot-clé par avis, stable pour un même avis, alterné entre avis", () => {
    const kws = ["brunch à Paris", "terrasse", "cocktails maison"];
    const r = { author: "Marie Dupont", text: "Super brunch", rating: 5 };
    expect(keywordFor(r, kws)).toBe(keywordFor({ ...r }, kws));
    const seen = new Set(
      Array.from({ length: 30 }, (_, i) => keywordFor({ author: `Client ${i}`, text: "Top", rating: 5 }, kws)),
    );
    expect(seen.size).toBe(3);
    expect(keywordFor(r, [])).toBeNull();
  });
  it("réponse : prénom et mot-clé ; {motcle} dans un modèle ; jamais de mot-clé ajouté sur un avis négatif", () => {
    const pos = buildReplyDraft(
      { author: "Marie Dupont", text: "Très bon", rating: 5 },
      { ...base, action: "remercier", template: null, keywords: ["brunch à Paris"] },
    );
    expect(pos.text).toContain("Bonjour Marie,");
    expect(pos.text).toContain("Au plaisir de vous retrouver pour brunch à Paris !");
    const tpl = buildReplyDraft(
      { author: "Paul", text: "", rating: 5 },
      {
        ...base,
        action: "remercier",
        template: "Merci {prenom} ! Notre {motcle} vous attend.",
        keywords: ["terrasse"],
      },
    );
    expect(tpl.text).toContain("Merci Paul ! Notre terrasse vous attend.");
    const neg = buildReplyDraft(
      { author: "Luc", text: "Froid", rating: 1 },
      { ...base, action: "alerte", template: null, keywords: ["brunch"] },
    );
    expect(neg.text).not.toContain("brunch");
  });
  it("règle effective : les mots-clés suivent l'action héritée (établissement, sinon organisation)", () => {
    const eff = resolvePolicy(
      {
        levels: { "5": { action: "remercier", keywords: ["brunch"] } },
        tone: null,
        language: null,
        forbiddenWords: null,
        emailAlerts: null,
        escalateTo: null,
      },
      null,
    );
    expect(eff.levels[5].keywords).toEqual(["brunch"]);
    expect(eff.levels[1].keywords).toEqual([]);
  });
});
