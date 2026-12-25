/** Tour 30 (Google) : horaires de la page publique et des données lues par les moteurs. */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { emptyWeek, fromGoogleSpecialHours } from "@/lib/google/fiche-edit";
import { closedButBookable, closedStatus, slotLabel, specialDaysLd, upcomingSpecialDays } from "@/lib/seo/opening-ld";
import { publicRestaurantLd } from "@/lib/seo/public-page";
import { hoursText } from "@/lib/seo/rules";

const svc = vi.hoisted(() => ({ page: vi.fn() }));
vi.mock("@/lib/services/marketing/visibility", () => ({
  publicRestaurantPage: svc.page,
  publicRestaurantUrl: (s: string) => `https://exemple.test/restaurant/${s}`,
}));

const base = {
  name: "Chez Test",
  description: null,
  addressLine: null,
  postalCode: null,
  city: null,
  phone: null,
  website: null,
  cuisines: [],
  priceRange: null,
  bookingUrl: null,
  menuUrl: null,
  links: [],
};
const week = {
  ...emptyWeek(),
  FRIDAY: [{ open: "12:00", close: "00:00" }],
  SATURDAY: [{ open: "00:00", close: "00:00" }],
};
const special = fromGoogleSpecialHours({
  specialHourPeriods: [
    { startDate: { year: 2026, month: 12, day: 31 }, openTime: { hours: 19 }, closeTime: { hours: 2 } },
    { startDate: { year: 2026, month: 12, day: 31 }, openTime: { hours: 12 }, closeTime: { hours: 15 } },
    { startDate: { year: 2026, month: 12, day: 25 }, closed: true },
    { startDate: { year: 2026, month: 11, day: 1 }, closed: true },
    { startDate: { year: 2027, month: 5, day: 1 }, closed: true },
  ],
});
const days = upcomingSpecialDays(special, "2026-12-25");

describe("horaires publics", () => {
  it("ouvert 24 h sur 24 : jamais 00:00 à 00:00, que Google lit « fermé »", () => {
    const spec = publicRestaurantLd({ ...base, hours: week }, "https://exemple.test/r").openingHoursSpecification as {
      opens: string;
      closes: string;
    }[];
    expect(spec.map((s) => [s.opens, s.closes])).toEqual([
      ["12:00", "00:00"],
      ["00:00", "23:59"],
    ]);
    expect(slotLabel({ open: "00:00", close: "00:00" })).toBe("24 h sur 24");
    expect(hoursText([{ day: 1, opens: "00:00", closes: "00:00" }])[0]).toMatch(/24 h sur 24$/);
  });

  it("jours particuliers : à venir sous 30 jours, une ligne par date", () => {
    expect(days).toEqual([
      { date: "2026-12-25", slots: [] },
      {
        date: "2026-12-31",
        slots: [
          { open: "12:00", close: "15:00" },
          { open: "19:00", close: "02:00" },
        ],
      },
    ]);
    expect(specialDaysLd(days)[0]).toMatchObject({
      opens: "00:00",
      closes: "00:00",
      validFrom: "2026-12-25",
      validThrough: "2026-12-25",
    });
    expect(upcomingSpecialDays(undefined, "2026-12-25")).toEqual([]);
  });

  it("fermé sur Google mais encore réservable : seulement les jours où un service tourne sans fermeture", () => {
    const services = [
      { name: "Midi", active: true, weekdays: [5] },
      { name: "Soir", active: true, weekdays: [5] },
      { name: "Brunch", active: false, weekdays: [7] },
    ];
    const shut = (service: string | null) => ({ day: "2026-12-25", closed: true, service });
    expect(closedButBookable(days, services, [])).toEqual(["2026-12-25"]);
    expect(closedButBookable(days, services, [shut("Midi")])).toEqual(["2026-12-25"]);
    expect(closedButBookable(days, services, [shut("Midi"), shut("Soir")])).toEqual([]);
    expect(closedButBookable(days, services, [shut(null)])).toEqual([]);
    expect(closedButBookable([{ date: "2026-12-27", slots: [] }], services, [])).toEqual([]);
  });

  it("la page montre les jours particuliers, et plus d'horaires quand la fiche est fermée", async () => {
    const { default: Page } = await import("@/app/restaurant/[slug]/page");
    const html = async (over: object) => {
      svc.page.mockResolvedValueOnce({
        ...base,
        slug: "chez-test",
        hours: week,
        specialDays: days,
        closed: null,
        bookingToken: null,
        allergenToken: null,
        ...over,
      });
      return renderToStaticMarkup(await Page({ params: Promise.resolve({ slug: "chez-test" }) }));
    };
    const open = await html({});
    expect(open).toContain("Jours particuliers");
    expect(open).toMatch(/vendredi 25 décembre<\/span> : Fermé/);
    expect(open).toContain("specialOpeningHoursSpecification");
    const closed = await html({ closed: closedStatus("CLOSED_TEMPORARILY") });
    expect(closed).toContain("Fermé temporairement.");
    expect(closed).not.toContain("Jours particuliers");
    expect(closed).not.toContain("openingHoursSpecification");
    expect(closedStatus("OPEN")).toBeNull();
  });
});
