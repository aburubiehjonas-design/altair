import { describe, expect, it } from "vitest";
import {
  auditChecks,
  auditScore,
  draftDescription,
  napHash,
  openingHours,
  plainProfile,
  restaurantJsonLd,
  suggestKeywords,
  type SeoInput,
} from "@/lib/seo/rules";

const base: SeoInput = {
  name: "Le Soleil",
  addressLine: "1 rue de la Paix",
  postalCode: "75002",
  city: "Paris",
  phone: "+33123456789",
  website: "https://lesoleil.fr",
  email: null,
  description: null,
  cuisines: ["française"],
  priceRange: "€€",
  menuUrl: null,
  links: { instagram: "https://instagram.com/lesoleil" },
  keywords: [],
  hours: [],
  bookingUrl: null,
};

describe("référencement : règles", () => {
  it("empreinte : insensible à la casse et aux espaces, sensible au téléphone", () => {
    expect(napHash(base)).toBe(napHash({ ...base, name: " le  SOLEIL " }));
    expect(napHash(base)).not.toBe(napHash({ ...base, phone: "+33999999999" }));
  });
  it("horaires déduits des services (dernière arrivée + durée, plafonnés à 23 h 59)", () => {
    expect(
      openingHours([
        { weekdays: [2, 1], firstTime: "12:00", lastTime: "13:30", durationMinutes: 90 },
        { weekdays: [1], firstTime: "19:00", lastTime: "22:30", durationMinutes: 120 },
      ]),
    ).toEqual([
      { day: 1, opens: "12:00", closes: "15:00" },
      { day: 1, opens: "19:00", closes: "23:59" },
      { day: 2, opens: "12:00", closes: "15:00" },
    ]);
  });
  it("JSON-LD schema.org sans note d'avis", () => {
    const ld = restaurantJsonLd({
      ...base,
      hours: [{ day: 6, opens: "19:00", closes: "23:00" }],
      bookingUrl: "https://altair.test/reserver/x",
    });
    expect(ld).toMatchObject({
      "@type": "Restaurant",
      name: "Le Soleil",
      telephone: "+33123456789",
      servesCuisine: ["française"],
      priceRange: "€€",
      acceptsReservations: true,
      address: { postalCode: "75002", addressLocality: "Paris" },
      sameAs: ["https://instagram.com/lesoleil"],
    });
    expect((ld.openingHoursSpecification as { dayOfWeek: string }[])[0]!.dayOfWeek).toBe("https://schema.org/Saturday");
    expect(ld).not.toHaveProperty("aggregateRating");
  });
  it("fiche texte, mots-clés et description proposés", () => {
    expect(plainProfile(base)).toContain("Adresse : 1 rue de la Paix, 75002 Paris");
    expect(suggestKeywords("Paris", ["Française"])).toContain("restaurant française Paris");
    expect(suggestKeywords(null, [])).toEqual([]);
    // Tour 27 : pas de mot doublé, « au Havre », et « ouvert dimanche » seulement si le restaurant l'est.
    const k = suggestKeywords("Le Havre", ["Restaurant italien", "Restaurant"], true);
    expect(k).toContain("restaurant italien Le Havre");
    expect(k).toContain("où manger au Havre");
    expect(k.join("|")).not.toMatch(/restaurant restaurant|dimanche/);
    expect(suggestKeywords("Paris", []).join("|")).toContain("ouvert dimanche");
    expect(draftDescription(base)).toContain("à Paris");
  });
  it("audit : score pondéré, annuaire à corriger quand l'information change", () => {
    const desc = draftDescription(base) + " Une cuisine française de saison au cœur de Paris.";
    const full = auditChecks({
      input: {
        ...base,
        description: desc,
        menuUrl: "https://x.fr/carte",
        hours: [{ day: 1, opens: "12:00", closes: "15:00" }],
        bookingUrl: "https://x",
      },
      listings: ["google", "apple", "bing", "thefork"].map((d) => ({ directory: d, status: "en_ligne", stale: false })),
      reviewUrl: "https://g.page/r",
      recentReviews: 5,
      repliedRecentReviews: 4,
    });
    const sc = auditScore(full);
    expect(sc.earned).toBe(sc.total);
    // La même description écrite sans accent cite bien la ville et la cuisine (comme la page Mots-clés).
    const bare = auditChecks({
      input: { ...base, city: "Orléans", cuisines: ["crêperie"], description: "Creperie bretonne a Orleans." },
      listings: [],
      reviewUrl: null,
      recentReviews: 0,
      repliedRecentReviews: 0,
    });
    expect(bare.find((c) => c.code === "local_words")!.ok).toBe(true);
    const stale = auditChecks({
      input: base,
      listings: [{ directory: "google", status: "en_ligne", stale: true }],
      reviewUrl: null,
      recentReviews: 0,
      repliedRecentReviews: 0,
    });
    expect(stale.find((c) => c.code === "consistent")!.ok).toBe(false);
    expect(stale.find((c) => c.code === "replies")!.ok).toBe(false);
  });
});
