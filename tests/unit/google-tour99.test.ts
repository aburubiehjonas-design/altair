import { describe, expect, it } from "vitest";
import { reviewCardSchema } from "@/lib/reputation/review-card-schema";
import { contentSchema } from "@/lib/services/marketing/google-posts";
import { settingsSchema } from "@/lib/services/marketing/google-posts-reglages";
import { reviewSchema } from "@/lib/services/marketing/reputation";
import { seoProfileSchema } from "@/lib/services/marketing/seo";

/** Tour 99 (C21-260) : une saisie refusée est expliquée en français, jamais par le texte anglais de la bibliothèque. */
const ANGLAIS = /Too (big|small)|Invalid|expected|received/;
const LONG = "x".repeat(70_000);
type Schema = { safeParse: (v: unknown) => { success: boolean; error?: { issues: { message: string }[] } } };
const messages = (s: Schema, v: unknown) => s.safeParse(v).error?.issues.map((i) => i.message) ?? [];

const FICHE = {
  establishmentId: "00000000-0000-4000-8000-000000000001",
  description: "",
  cuisines: "",
  priceRange: "",
  phone: "",
  email: "",
  website: "",
  menuUrl: "",
  links: {},
  keywords: "",
};
const REGLAGES = {
  enabled: true,
  srcPhotos: true,
  scheduleMode: "weekdays",
  weekdays: ["1"],
  perWeek: "3",
  postTime: "11:00",
  leadHours: "24",
  reviewMinRating: "4",
  language: "fr",
};

describe("C21-260 : messages des formulaires Google", () => {
  it("deux numéros dans la case Téléphone : la fiche dit quoi écrire", () => {
    expect(messages(seoProfileSchema, { ...FICHE, phone: "01 42 00 00 00 / 06 12 34 56 78" })).toEqual([
      "Un seul numéro de téléphone dans cette case (ex. 06 12 34 56 78).",
    ]);
  });

  it.each([
    ["fiche Référencement", seoProfileSchema, ["phone", "email", "cuisines", "keywords", "website", "menuUrl"], FICHE],
    [
      "actualité",
      contentSchema,
      "ctaUrl eventTitle eventStartDate eventStartTime eventEndDate eventEndTime offerCoupon offerUrl offerTerms".split(
        " ",
      ),
      { topicType: "EVENT", summary: "Bonjour à tous" },
    ],
    [
      "avis saisi à la main",
      reviewSchema,
      ["author", "text", "url"],
      { establishmentId: FICHE.establishmentId, source: "google", reviewedOn: "2026-12-20", rating: "4" },
    ],
    [
      "réglages des actualités",
      settingsSchema,
      ["perWeek", "leadHours", "reviewMinRating", "language", "postTime", "defaultCtaUrl"],
      REGLAGES,
    ],
  ] as [string, Schema, string[], Record<string, unknown>][])(
    "%s : texte trop long ou illisible",
    (_n, s, cles, bon) => {
      expect(messages(s, bon)).toEqual([]);
      for (const k of cles) {
        const m = messages(s, { ...bon, [k]: LONG });
        expect(m.length, k).toBeGreaterThan(0);
        expect(m.join(" "), k).not.toMatch(ANGLAIS);
      }
    },
  );

  it("réglages des actualités et carte d'avis : nombres hors limites", () => {
    for (const v of ["1e400", "0", "99999999999999999999"])
      for (const k of ["perWeek", "leadHours", "reviewMinRating"])
        expect(messages(settingsSchema, { ...REGLAGES, [k]: v }).join(" "), `${k} ${v}`).toMatch(/^[A-ZÉ].*\d/);
    expect(messages(settingsSchema, { ...REGLAGES, weekdays: ["9"] })).toEqual(["Jour de la semaine invalide."]);
    const carte = {
      colors: { fond: "#0c3974", texte: "#ffffff", accent: "#e8b931", verso: "#ffffff" },
      infos: {},
      custom: { w: 1, h: 5000 },
      qrMm: 3,
    };
    const m = messages(reviewCardSchema, carte);
    expect(m).toHaveLength(3);
    expect(m.join(" ")).not.toMatch(ANGLAIS);
  });
});
