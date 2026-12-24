import { describe, expect, it } from "vitest";
import {
  bookingConflicts,
  compareNap,
  hoursHash,
  shownHours,
  normAddress,
  normName,
  normPhone,
  normWebsite,
  weekFromServices,
} from "@/lib/seo/consistency";
import { isBranded, isoWeek, themeOf, weeklyTasks, type WeeklyInput } from "@/lib/seo/weekly";
import { publicRestaurantLd, restaurantSlug, SLUG_RE } from "@/lib/seo/public-page";
import { emptyWeek } from "@/lib/google/fiche-edit";

const week = weekFromServices([
  { day: 1, opens: "12:00", closes: "14:30" },
  { day: 1, opens: "19:00", closes: "22:30" },
  { day: 6, opens: "19:00", closes: "23:00" },
]);

describe("Visible partout : cohérence des infos", () => {
  it("normalise adresse, téléphone et site comme un humain les lit", () => {
    expect(normAddress("12 bd St-Germain, 75005 Paris, France")).toBe(
      normAddress("12 Boulevard Saint Germain 75005 PARIS"),
    );
    expect(normPhone("+33 1 23 45 67 89")).toBe(normPhone("01.23.45.67.89"));
    expect(normPhone("+33 (0)1 23 45 67 89")).toBe("0123456789");
    expect(normPhone("0033 1 23 45 67 89")).toBe("0123456789");
    expect(normName("Au Sacré-Cœur & Co")).toBe(normName("Au Sacre Coeur et Co"));
    // Contre-audit CA21-02 : écritures différentes, même restaurant.
    expect(normName("Le St-Paul")).toBe(normName("Le Saint Paul"));
    expect(normName("Ste Anne")).toBe(normName("Sainte-Anne"));
    expect(normName("Le Steak")).toBe("le steak");
    expect(normAddress("12 bis rue X, 75001 Paris")).toBe(normAddress("12bis r X 75001 Paris"));
    expect(normWebsite("https://bistrot.fr/index.html")).toBe(normWebsite("https://www.bistrot.fr/"));
    expect(normWebsite("https://www.bistrot.fr/?utm_source=gmb")).toBe(normWebsite("http://bistrot.fr"));
  });

  it("compare champ par champ et nomme les jours d'horaires différents", () => {
    const google = { ...week, SATURDAY: [{ open: "19:00", close: "23:30" }] };
    const r = compareNap(
      {
        name: "Le Bistrot",
        address: "3 quai Saint-Antoine, 69002 Lyon",
        phone: "+33478000000",
        website: "https://bistrot.fr",
        hours: week,
      },
      {
        name: "Le Bistrot",
        address: "3 Quai St Antoine, 69002 Lyon, France",
        phone: "04 78 00 00 01",
        website: null,
        hours: google,
      },
    );
    expect(Object.fromEntries(r.map((f) => [f.field, f.state]))).toEqual({
      name: "identique",
      address: "identique",
      phone: "different",
      website: "absent_site",
      hours: "different",
    });
    expect(r.find((f) => f.field === "hours")!.days).toEqual(["SATURDAY"]);
  });

  it("empreinte des horaires stable à l'ordre des plages", () => {
    const shuffled = { ...week, MONDAY: [...week.MONDAY].reverse() };
    expect(hoursHash(shuffled)).toBe(hoursHash(week));
    expect(hoursHash(emptyWeek())).not.toBe(hoursHash(week));
  });
});

describe("Horaires : la fiche Google d'abord, l'estimation sinon (tour 7)", () => {
  const est = [{ day: 1, opens: "12:00", closes: "15:45" }];
  it("les horaires déduits des réservations ne remplacent jamais ceux de Google", () => {
    expect(shownHours(week, est)[0]).toEqual({ day: 1, opens: "12:00", closes: "14:30" });
    expect(shownHours(null, est)).toEqual(est);
    expect(shownHours(emptyWeek(), est)).toEqual(est);
  });
  it("soirée jusqu'à 2 h, dernière arrivée à 0 h 30 : aucune contradiction", () => {
    const g = { ...emptyWeek(), FRIDAY: [{ open: "18:00", close: "02:00" }] };
    expect(bookingConflicts([{ weekdays: [5], firstTime: "19:00", lastTime: "00:30" }], g)).toEqual([]);
    expect(bookingConflicts([{ weekdays: [5], firstTime: "19:00", lastTime: "02:30" }], g)).toEqual(["FRIDAY"]);
  });

  it("alerte seulement sur une vraie contradiction", () => {
    const svc = (weekdays: number[], firstTime: string, lastTime: string) => ({ weekdays, firstTime, lastTime });
    const ok = [svc([1], "12:00", "14:00"), svc([1, 6], "19:00", "22:00")];
    expect(bookingConflicts(ok, week)).toEqual([]); // durée d'une table : la fin estimée diffère, ce n'est pas une erreur
    expect(bookingConflicts([...ok, svc([2], "12:00", "14:00")], week)).toEqual(["TUESDAY"]); // Google dit fermé
    expect(bookingConflicts([svc([1], "12:00", "14:00")], week)).toEqual(["SATURDAY"]); // aucun service ce jour-là
    expect(bookingConflicts([svc([1], "11:00", "14:00"), svc([6], "19:00", "22:00")], week)).toEqual(["MONDAY"]);
    const late = { ...emptyWeek(), FRIDAY: [{ open: "18:00", close: "02:00" }] };
    expect(bookingConflicts([svc([5], "19:00", "23:30")], late)).toEqual([]); // ferme après minuit
  });
});

describe("Visible partout : à faire de la semaine", () => {
  const base: WeeklyInput = {
    name: "Le Bistrot du Port",
    description: "Restaurant à Lyon, cuisine française.",
    keywords: [],
    hours: week,
    googlePostsLast7Days: 0,
    unrepliedReviews: 0,
    mismatchSites: 0,
    publicPage: true,
    missingMain: [],
  };

  it("semaine ISO", () => {
    expect(isoWeek("2026-12-13")).toBe("2026-W50");
    expect(isoWeek("2026-12-14")).toBe("2026-W51");
    expect(isoWeek("2027-01-01")).toBe("2026-W53");
    expect(isoWeek("2021-01-04")).toBe("2021-W01");
  });

  it("ignore les recherches sur le nom, propose les autres", () => {
    expect(isBranded("bistrot du port lyon", "Le Bistrot du Port")).toBe(true);
    expect(themeOf("Brunch Lyon 2e")).toBe("brunch");
    const t = weeklyTasks({
      ...base,
      keywords: [
        { keyword: "bistrot du port", count: 300, below: null },
        { keyword: "brunch lyon", count: 120, below: null },
        { keyword: "restaurant ouvert dimanche lyon", count: null, below: 15 },
      ],
    });
    const codes = t.map((x) => x.code);
    expect(codes).toContain("desc:brunch lyon");
    expect(codes).not.toContain("desc:bistrot du port");
    expect(codes).toContain("jour:SUNDAY");
    expect(t.find((x) => x.code === "post")!.label).toContain("brunch");
  });

  it("mots courants et ville du nom : « brasserie lyon » reste une recherche à gagner", () => {
    expect(isBranded("brasserie lyon", "Brasserie Lumière", "Lyon")).toBe(false);
    expect(isBranded("lumiere lyon", "Brasserie Lumière", "Lyon")).toBe(true);
    expect(isBranded("restaurant lyon", "Restaurant de Lyon", "Lyon")).toBe(false);
    expect(isBranded("restaurant de lyon avis", "Restaurant de Lyon", "Lyon")).toBe(true);
    expect(isBranded("chez paul", "Chez Ida")).toBe(false);
  });

  it("sans recherches Google : seulement les tâches réelles", () => {
    expect(weeklyTasks({ ...base, googlePostsLast7Days: 1 })).toEqual([]);
    const t = weeklyTasks({
      ...base,
      googlePostsLast7Days: 1,
      unrepliedReviews: 3,
      mismatchSites: 2,
      publicPage: false,
      missingMain: [{ code: "apple", label: "Apple Plans", url: "https://businessconnect.apple.com/" }],
    });
    expect(t.map((x) => x.code)).toEqual(["avis", "coherence", "page", "site:apple"]);
    expect(t.length).toBeLessThanOrEqual(7);
  });
});

describe("Visible partout : page publique", () => {
  it("adresse lisible, sans accents", () => {
    expect(restaurantSlug("L'Étoile d'Été", "Saint-Étienne")).toBe("l-etoile-d-ete-saint-etienne");
    expect(SLUG_RE.test(restaurantSlug("!!!", null))).toBe(true);
  });

  it("balisage Restaurant sans note ni avis", () => {
    const ld = publicRestaurantLd(
      {
        name: "Le Bistrot",
        description: null,
        addressLine: "3 quai",
        postalCode: "69002",
        city: "Lyon",
        phone: "+33478000000",
        website: null,
        cuisines: ["française"],
        priceRange: "€€",
        hours: week,
        bookingUrl: "https://x.test/reserver/a",
        menuUrl: "https://x.test/carte/b",
        links: ["https://instagram.com/b"],
      },
      "https://x.test/restaurant/le-bistrot-lyon",
    );
    expect(ld).toMatchObject({
      "@type": "Restaurant",
      url: "https://x.test/restaurant/le-bistrot-lyon",
      hasMenu: "https://x.test/carte/b",
      acceptsReservations: true,
      sameAs: ["https://instagram.com/b"],
    });
    expect((ld.openingHoursSpecification as unknown[]).length).toBe(3);
    expect(JSON.stringify(ld)).not.toMatch(/aggregateRating|ratingValue|"review"/);
  });
});
