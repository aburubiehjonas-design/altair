/** Influenceurs v0.383 : lecture du @compte ou du lien, code en salle, statut automatique, coûts sans flottant. */
import { describe, expect, it } from "vitest";
import { autoStatus, baseCode, freeCode, isBot, outcome, parseEuros, parseProfile } from "@/lib/influence/rules";

describe("parseProfile", () => {
  it("@compte seul : Instagram par défaut", () => {
    expect(parseProfile("@lea.mange.paris")).toEqual({ platform: "instagram", handle: "lea.mange.paris", profileUrl: "https://www.instagram.com/lea.mange.paris/" });
  });
  it("liens Instagram, TikTok, YouTube, Facebook reconnus", () => {
    expect(parseProfile("https://www.instagram.com/lea.mange/?hl=fr").handle).toBe("lea.mange");
    expect(parseProfile("https://www.tiktok.com/@paris.food").platform).toBe("tiktok");
    expect(parseProfile("https://www.tiktok.com/@paris.food").handle).toBe("paris.food");
    expect(parseProfile("youtube.com/@ChefMax").platform).toBe("youtube");
    expect(parseProfile("https://m.facebook.com/bonnesadresses").handle).toBe("bonnesadresses");
  });
  it("lien d'une publication Instagram : pas de compte inventé", () => {
    expect(parseProfile("https://www.instagram.com/p/Cxyz123/").handle).toBe("Cxyz123");
    expect(parseProfile("https://www.instagram.com/reel/").handle).toBeNull();
  });
  it("autre site : blog", () => {
    const p = parseProfile("https://lesbonnestables.fr/article/1");
    expect(p.platform).toBe("blog");
    expect(p.handle).toBe("lesbonnestables.fr");
  });
  it("vide", () => expect(parseProfile("  ").handle).toBeNull());
});

describe("code en salle", () => {
  it("lettres du compte en majuscules, sans accent", () => {
    expect(baseCode("Léa", "lea.mange")).toBe("LEAMANGE");
    expect(baseCode("Zoé", null)).toBe("ZOE");
    expect(baseCode("Al", null)).toBe("ALINFLU");
  });
  it("code déjà pris : suffixe", () => {
    expect(freeCode("LEA", new Set(["LEA"]))).toBe("LEA2");
    expect(freeCode("LEAMANGE", new Set(["LEAMANGE", "LEAMANG2"]))).toBe("LEAMANG3");
  });
});

describe("statut automatique", () => {
  const today = "2026-12-13";
  it("contenu publié → Publié", () => expect(autoStatus({ status: "venu", visitOn: "2026-12-01", contentUrl: "https://x.fr" }, today)).toBe("publie"));
  it("visite passée → Venu ; à venir → Visite prévue", () => {
    expect(autoStatus({ status: "prevu", visitOn: "2026-12-10", contentUrl: null }, today)).toBe("venu");
    expect(autoStatus({ status: "a_contacter", visitOn: "2026-12-20", contentUrl: null }, today)).toBe("prevu");
  });
  it("annulé ne bouge pas", () => expect(autoStatus({ status: "annule", visitOn: "2026-12-01", contentUrl: "https://x.fr" }, today)).toBe("annule"));
});

describe("coûts", () => {
  it("valeur ÷ personnes, au centime", () => {
    const o = outcome("80.0000", 40, 30, 3);
    expect(o.costPerPerson).toBe("2,67\u00a0€");
    expect(o.costPerWalkIn).toBe("26,67\u00a0€");
  });
  it("sans valeur ou sans personne : absent, jamais 0", () => {
    expect(outcome(null, 5, 5, 1).costPerPerson).toBeNull();
    expect(outcome("50", 0, 0, 0).costPerWalkIn).toBeNull();
  });
  it("saisie en euros", () => {
    expect(parseEuros("45,50 €")).toBe("45.50");
    expect(parseEuros("")).toBeNull();
    expect(() => parseEuros("abc")).toThrow(/Montant/);
  });
});

describe("robots", () => {
  it("aperçus de liens ignorés, téléphone compté", () => {
    expect(isBot("WhatsApp/2.23")).toBe(true);
    expect(isBot(null)).toBe(true);
    expect(isBot("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148")).toBe(false);
  });
});
