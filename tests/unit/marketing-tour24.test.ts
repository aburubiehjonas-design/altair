import { describe, expect, it } from "vitest";
import { auditChecks, type SeoInput } from "@/lib/seo/rules";
import { weeklyTasks, type WeeklyInput } from "@/lib/seo/weekly";
import { emptyWeek } from "@/lib/google/fiche-edit";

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

const semaine: WeeklyInput = {
  name: "Le Bistrot",
  city: "Paris",
  description: null,
  keywords: [{ keyword: "restaurant italien paris", count: 40, below: null }],
  hours: null,
  googlePostsLast7Days: 1,
  unrepliedReviews: 0,
  mismatchSites: 0,
  publicPage: true,
  missingMain: [],
};
const codes = (i: Partial<WeeklyInput>) => weeklyTasks({ ...semaine, ...i }).filter((t) => t.code.startsWith("desc:"));

describe("référencement : conseils justes", () => {
  it("un lien TheFork ou Tripadvisor ne compte pas comme réseau social", () => {
    expect(social({ thefork: "https://www.thefork.fr/x" })).toBe(false);
    expect(social({ thefork: "https://www.thefork.fr/x", facebook: "https://facebook.com/x" })).toBe(true);
    expect(social({})).toBe(false);
  });

  it("une recherche déjà citée dans la description n'est plus demandée, même écrite autrement", () => {
    expect(codes({})).toHaveLength(1);
    expect(codes({ description: "Restaurants italiens à Paris, cuisine maison." })).toEqual([]);
    expect(codes({ description: "Un café à Lyon." })).toHaveLength(1);
  });

  it("un jour fermé sur la fiche mène à la page où les horaires se corrigent", () => {
    const t = weeklyTasks({
      ...semaine,
      keywords: [{ keyword: "restaurant ouvert dimanche", count: 40, below: null }],
      hours: { ...emptyWeek(), MONDAY: [{ open: "12:00", close: "15:00" }] },
    }).find((x) => x.code === "jour:SUNDAY");
    expect(t?.href).toBe("/reputation/fiche");
  });
});
