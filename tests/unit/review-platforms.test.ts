/** « Mes notes partout » v0.396 : saisie de la note, moyenne pondérée, tendance, choix de la plateforme du QR code. */
import { describe, expect, it } from "vitest";
import {
  combinedRating,
  isStale,
  parseCount,
  parseRating,
  pickQrPlatform,
  ratingDelta,
  ratingFromApi,
  cleanUrl,
  RATING_PLATFORMS,
} from "@/lib/reputation/platforms";
import { qrLink } from "@/lib/services/marketing/review-platforms";

describe("notes par plateforme", () => {
  it("note recopiée : virgule, point, « /5 », arrondie à une décimale, entre 1 et 5", () => {
    expect(parseRating("4,5")).toBe("4.5");
    expect(parseRating("4.46")).toBe("4.5");
    expect(parseRating("4")).toBe("4.0");
    expect(parseRating("4,3/5")).toBe("4.3");
    expect(parseRating("9")).toBeNull();
    expect(parseRating("0,5")).toBeNull();
    expect(parseRating("abc")).toBeNull();
  });
  it("nombre d'avis : espaces de milliers, vide = inconnu, invalide refusé", () => {
    expect(parseCount("1 204")).toBe(1204);
    expect(parseCount("")).toBeNull();
    expect(parseCount("12a")).toBeUndefined();
  });
  it("note lue chez Google arrondie sans flottant", () => {
    expect(ratingFromApi(4.6)).toBe("4.6");
    expect(ratingFromApi(4.55)).toBe("4.6");
    expect(ratingFromApi(0)).toBeNull();
  });
  it("note globale pondérée par le nombre d'avis", () => {
    expect(
      combinedRating([
        { rating: "4.8", count: 900 },
        { rating: "4.0", count: 100 },
        { rating: "3.0", count: null },
      ]),
    ).toEqual({ rating: "4.7", count: 1000, platforms: 2 });
    expect(combinedRating([{ rating: null, count: 3 }])).toBeNull();
  });
  it("tendance et note à mettre à jour après 7 jours", () => {
    expect(ratingDelta("4.5", "4.3")).toBe("+0,2");
    expect(ratingDelta("4.1", "4.3")).toBe("−0,2");
    expect(ratingDelta("4.1", "4.1")).toBe("=");
    expect(ratingDelta("4.1", null)).toBeNull();
    expect(isStale("2026-12-06", "2026-12-13")).toBe(false);
    expect(isStale("2026-12-05", "2026-12-13")).toBe(true);
    expect(isStale(null, "2026-12-13")).toBe(true);
  });
  it("liens https seulement", () => {
    expect(cleanUrl(" https://www.tripadvisor.fr/x ")).toBe("https://www.tripadvisor.fr/x");
    expect(cleanUrl("")).toBeNull();
    expect(cleanUrl("http://x.fr")).toBeUndefined();
    // Adresse que le navigateur ne sait pas ouvrir : le QR code imprimé tomberait en panne.
    expect(cleanUrl("https://%zz")).toBeUndefined();
  });
});

describe("QR code équilibré", () => {
  const g = { code: "google" as const, reviewUrl: "https://g.page/r/x/review", inQr: true, count: 900, rating: "4.6" };
  const t = {
    code: "tripadvisor" as const,
    reviewUrl: "https://www.tripadvisor.fr/UserReviewEdit-x",
    inQr: true,
    count: 120,
    rating: "4.4",
  };
  const f = {
    code: "facebook" as const,
    reviewUrl: "https://www.facebook.com/x/reviews",
    inQr: true,
    count: 120,
    rating: "4.1",
  };
  it("envoie vers la plateforme qui a le moins d'avis, puis la note la plus basse", () => {
    expect(pickQrPlatform([g, t])?.code).toBe("tripadvisor");
    expect(pickQrPlatform([g, t, f])?.code).toBe("facebook");
  });
  it("jamais vers une plateforme décochée, sans lien, ou qui interdit de demander des avis", () => {
    expect(pickQrPlatform([g, { ...t, inQr: false }])?.code).toBe("google");
    expect(pickQrPlatform([g, { ...t, reviewUrl: null }])?.code).toBe("google");
    expect(
      pickQrPlatform([
        g,
        { code: "thefork", reviewUrl: "https://www.thefork.fr/x", inQr: true, count: 3, rating: "4.0" },
        { code: "yelp", reviewUrl: "https://www.yelp.fr/x", inQr: true, count: 1, rating: "3.0" },
      ])?.code,
    ).toBe("google");
    expect(RATING_PLATFORMS.filter((p) => p.qr).map((p) => p.code)).toEqual(["google", "tripadvisor", "facebook"]);
  });
  it("lien imprimé : ALTAIR seulement s'il y a au moins deux plateformes, sinon Google direct", () => {
    const rows = [
      { ...g, qrAllowed: true },
      { ...t, qrAllowed: true },
    ];
    expect(qrLink("equilibre", "jeton-de-test-123456", rows, "https://altair.paris")).toBe(
      "https://altair.paris/avis/jeton-de-test-123456",
    );
    expect(qrLink("google", "jeton-de-test-123456", rows, "https://altair.paris")).toBe(g.reviewUrl);
    expect(qrLink("equilibre", "jeton-de-test-123456", [rows[0]!], "https://altair.paris")).toBe(g.reviewUrl);
    expect(qrLink("equilibre", null, rows, "https://altair.paris")).toBe(g.reviewUrl);
  });
});
