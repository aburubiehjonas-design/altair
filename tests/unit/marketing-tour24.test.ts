import { describe, expect, it } from "vitest";
import { auditChecks, type SeoInput } from "@/lib/seo/rules";

const fiche: SeoInput = {
  name: "Le Bistrot",
  addressLine: null,
  postalCode: null,
  city: "Paris",
  phone: null,
  website: null,
  email: null,
  description: null,
  cuisines: [],
  priceRange: null,
  menuUrl: null,
  links: {},
  keywords: [],
  hours: [],
  bookingUrl: null,
};
const social = (links: SeoInput["links"]) =>
  auditChecks({
    input: { ...fiche, links },
    listings: [],
    reviewUrl: null,
    recentReviews: 0,
    repliedRecentReviews: 0,
  }).find((c) => c.code === "social")!.ok;

describe("référencement : conseils justes", () => {
  it("un lien TheFork ou Tripadvisor ne compte pas comme réseau social", () => {
    expect(social({ thefork: "https://www.thefork.fr/x" })).toBe(false);
    expect(social({ thefork: "https://www.thefork.fr/x", facebook: "https://facebook.com/x" })).toBe(true);
    expect(social({})).toBe(false);
  });
});
