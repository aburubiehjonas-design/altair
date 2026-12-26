/** Audit 360°, chantier 21 Google, tour 51 : recherches Google, horaires de réservation, adresses et fermetures. */
import { describe, expect, it } from "vitest";
import { claimsSupported, isPraise, otherCuisine, ownWords, searchCaution, writable } from "@/lib/seo/claims";
import { bookingConflicts, normAddress } from "@/lib/seo/consistency";
import { cuisineKeywords, plainProfile, type SeoInput } from "@/lib/seo/rules";
import { tokens } from "@/lib/seo/words";
import { weeklyTasks } from "@/lib/seo/weekly";
import { emptyWeek } from "@/lib/google/fiche-edit";
import { reservationRequestedMail } from "@/lib/mail/messages";

const said = ["Italienne", "Pizza", "Restaurant italien"];
const own = ownWords(said);
const mine = new Set(said.flatMap(tokens));
const caution = (k: string) => searchCaution(k, "Paris", mine);

describe("recherches Google", () => {
  it("un service, un plat ou une recherche en anglais n'est pas le nom d'un autre restaurant", () => {
    for (const k of [
      "restaurant climatisé paris",
      "restaurant avec parking",
      "restaurant chien accepté",
      "pizza truffe paris",
      "où manger ce soir",
      "italian restaurant paris",
      "pizzeria napolitaine paris",
    ])
      expect(caution(k), k).toBeNull();
    expect(caution("italian restaurant near me")).toBe("proche");
  });
  it("le nom d'un autre lieu reste signalé", () => {
    for (const k of ["chez marcel paris", "au chien qui fume", "restaurant paris bastille"])
      expect(caution(k), k).toBe("nom");
  });
  it("un service non déclaré reste « seulement si vous le proposez », une étoile n'est jamais conseillée", () => {
    expect(claimsSupported("restaurant climatisé paris", own)).toBe(false);
    expect(claimsSupported("pizzeria napolitaine paris", own)).toBe(false);
    expect(isPraise("restaurant étoilé paris")).toBe(true);
    expect(isPraise("best pizza paris")).toBe(true);
  });
  it("une cuisine de région n'est pas étrangère à celle du pays ; une autre cuisine l'est", () => {
    expect(otherCuisine("restaurant sicilien paris", own)).toBe(false);
    expect(otherCuisine("restaurant péruvien paris", own)).toBe(true);
    expect(otherCuisine("japanese restaurant paris", own)).toBe(true);
    expect(otherCuisine("italian restaurant paris", own)).toBe(false);
  });
  it("une question ou de l'anglais n'est pas à recopier dans la description", () => {
    expect(writable("où manger ce soir")).toBe(false);
    expect(writable("restaurant climatisé paris")).toBe(true);
    const tasks = weeklyTasks({
      name: "Chez Test",
      city: "Paris",
      description: "Une adresse simple.",
      own: said,
      keywords: ["où manger ce soir", "italian restaurant paris", "restaurant climatisé paris"].map((keyword) => ({
        keyword,
        count: 40,
        below: null,
      })),
      hours: null,
      googlePostsLast7Days: 1,
      unrepliedReviews: 0,
      mismatchSites: 0,
      publicPage: true,
      missingMain: [],
    });
    expect(tasks.map((t) => t.code)).toEqual(["desc:restaurant climatise paris"]);
    expect(tasks[0]!.detail).toContain("seulement si vous le proposez");
  });
  it("« brasserie paris », jamais « restaurant brasserie paris »", () => {
    expect(cuisineKeywords("Brasserie")).toEqual({ restaurant: "brasserie", dish: "brasserie" });
    expect(cuisineKeywords("Vietnamien")).toEqual({
      restaurant: "restaurant vietnamien",
      dish: "cuisine vietnamienne",
    });
    expect(cuisineKeywords("Gastronomique")?.dish).toBe("cuisine gastronomique");
    expect(cuisineKeywords("Pizza")).toEqual({ restaurant: "restaurant pizza", dish: "pizza" });
  });
});

describe("réservations et fiche Google", () => {
  const service = (firstTime: string, lastTime: string) => [{ weekdays: [1], firstTime, lastTime }];
  const monday = (...s: [string, string][]) => ({
    ...emptyWeek(),
    MONDAY: s.map(([open, close]) => ({ open, close })),
  });
  it("un service continu contredit une fiche fermée l'après-midi", () => {
    expect(bookingConflicts(service("12:00", "22:00"), monday(["12:00", "14:30"], ["19:00", "22:30"]))).toEqual([
      "MONDAY",
    ]);
  });
  it("deux plages qui se suivent, ou une soirée après minuit : aucune fausse alerte", () => {
    expect(bookingConflicts(service("12:00", "22:00"), monday(["15:00", "23:00"], ["12:00", "15:00"]))).toEqual([]);
    expect(bookingConflicts(service("19:00", "00:30"), monday(["18:00", "02:00"]))).toEqual([]);
  });
  it("la même adresse écrite autrement est la même", () => {
    for (const [a, b] of [
      ["12 rue du Gal Leclerc, 75014 Paris", "12 Rue du Général Leclerc, 75014 Paris, France"],
      ["3 av. du Dr Roux, 75015 Paris", "3 Avenue du Docteur Roux, 75015 Paris"],
      ["4 rue N.-D. de Lorette", "4 rue Notre-Dame de Lorette"],
      ["8 rue X, 75001 PARIS CEDEX 01", "8 rue X, 75001 Paris"],
      ["8 rue X, 75011 Paris 11e", "8 rue X, 75011 Paris"],
    ])
      expect(normAddress(a), a).toBe(normAddress(b));
    expect(normAddress("8 rue X, 75011 Paris")).not.toBe(normAddress("8 rue X, 75012 Paris"));
  });
});

describe("texte à copier et dates", () => {
  const input: SeoInput = {
    name: "Chez Test",
    addressLine: null,
    postalCode: null,
    city: "Paris",
    phone: null,
    website: null,
    description: null,
    cuisines: [],
    priceRange: null,
    email: null,
    menuUrl: null,
    links: {},
    keywords: [],
    hours: [{ day: 1, opens: "12:00", closes: "14:30" }],
    bookingUrl: null,
  };
  it("fermé sur Google : les horaires habituels ne sont plus écrits", () => {
    const t = plainProfile({ ...input, closed: "temporaire" });
    expect(t).toContain("Horaires : fermé temporairement");
    expect(t).not.toContain("lundi");
  });
  it("les jours particuliers sont écrits", () => {
    expect(plainProfile({ ...input, specialDays: [{ date: "2027-01-01", slots: [] }] })).toContain(
      "- 01/01/2027 : fermé",
    );
  });
  it("l'e-mail au client écrit « 1er janvier »", () => {
    const m = JSON.stringify(
      reservationRequestedMail({
        name: "Léa",
        restaurant: "Chez Test",
        day: "2027-01-01",
        time: "20:00",
        covers: 2,
        sender: "Chez Test",
      } as Parameters<typeof reservationRequestedMail>[0]),
    );
    expect(m).toContain("vendredi 1er janvier");
  });
});
