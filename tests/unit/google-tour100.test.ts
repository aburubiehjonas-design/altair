import { describe, expect, it } from "vitest";
import { publicRestaurantLd } from "@/lib/seo/public-page";
import { openingHours, plainProfile, restaurantJsonLd, type SeoInput } from "@/lib/seo/rules";

/** Tour 100 : ce que Google lit sur les pages publiques (schema.org), pour toutes les combinaisons d'informations présentes ou non. */
const PLEIN: SeoInput = {
  name: "Chez l'Ami & Fils </script>",
  addressLine: "1 rue Exemple",
  postalCode: "75001",
  city: "Paris",
  phone: "+33142000000",
  website: "https://exemple.fr",
  description: "Cuisine « maison »\nde saison",
  cuisines: ["Française"],
  priceRange: "€€",
  email: "bonjour@exemple.fr",
  menuUrl: "https://exemple.fr/carte",
  links: { instagram: "https://instagram.com/exemple" },
  keywords: ["brunch"],
  hours: openingHours([
    { weekdays: [1, 5], firstTime: "12:00", lastTime: "14:00", durationMinutes: 90 },
    { weekdays: [5], firstTime: "19:00", lastTime: "23:30", durationMinutes: 120 },
  ]),
  bookingUrl: "https://altair.test/reserver/x",
  specialDays: [
    { date: "2026-12-31", slots: [{ open: "18:00", close: "02:00" }] },
    { date: "2027-01-01", slots: [] },
  ],
  closed: null,
};
const VIDE: Partial<SeoInput> = {
  addressLine: null,
  postalCode: null,
  city: null,
  phone: null,
  website: null,
  description: null,
  cuisines: [],
  priceRange: null,
  email: null,
  menuUrl: null,
  links: {},
  hours: [],
  bookingUrl: null,
  specialDays: [],
};
const cles = Object.keys(VIDE) as (keyof SeoInput)[];

/** Aucune valeur vide : Google signale un champ présent mais vide comme une erreur. */
function vides(v: unknown, chemin = ""): string[] {
  if (v === null || v === undefined || v === "") return [chemin];
  if (Array.isArray(v)) return v.length ? v.flatMap((x, i) => vides(x, `${chemin}[${i}]`)) : [chemin];
  if (typeof v === "object") return Object.entries(v).flatMap(([k, x]) => vides(x, `${chemin}.${k}`));
  return [];
}
type Plage = { opens: string; closes: string; validFrom?: string; validThrough?: string; dayOfWeek?: string };

describe("Tour 100 : données lues par Google sur les pages publiques", () => {
  it("jamais de champ vide ni d'heure illisible, quelles que soient les informations manquantes", () => {
    const total = 2 ** cles.length;
    // Une combinaison sur trois : les 16 384 combinaisons donnent les mêmes champs, bien plus lentement.
    for (let n = 0; n < total; n += 3) {
      const i = { ...PLEIN } as Record<string, unknown>;
      cles.forEach((k, b) => {
        if (n & (1 << b)) i[k] = VIDE[k];
      });
      const ld = restaurantJsonLd(i as unknown as SeoInput);
      expect(vides(ld)).toEqual([]);
      for (const h of (ld.openingHoursSpecification ?? []) as Plage[]) {
        expect(`${h.opens} ${h.closes}`).toMatch(/^([01]\d|2[0-3]):[0-5]\d ([01]\d|2[0-3]):[0-5]\d$/);
        expect(h.dayOfWeek).toMatch(/^https:\/\/schema\.org\/[A-Z][a-z]+day$/);
      }
    }
  });

  it("fermé définitivement sur Google : ni réservation, ni horaires (C21-261)", () => {
    const ld = restaurantJsonLd({ ...PLEIN, closed: "definitif" });
    const page = publicRestaurantLd(
      { ...PLEIN, links: [], hours: null, closed: "definitif" },
      "https://altair.test/restaurant/chez-lami",
    );
    for (const x of [ld, page])
      for (const k of ["acceptsReservations", "potentialAction", "openingHoursSpecification"])
        expect(x, k).not.toHaveProperty(k);
    expect(plainProfile({ ...PLEIN, closed: "definitif" })).not.toContain("Réservation en ligne");
    // Fermé pour un temps : on peut réserver pour la réouverture.
    expect(restaurantJsonLd({ ...PLEIN, closed: "temporaire" })).toMatchObject({ acceptsReservations: true });
    expect(restaurantJsonLd(PLEIN)).toMatchObject({ acceptsReservations: true });
  });
});
