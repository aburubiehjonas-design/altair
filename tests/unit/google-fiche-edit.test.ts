import { describe, expect, it } from "vitest";
import {
  buildFichePatch,
  emptyWeek,
  fromGoogleHours,
  mapFicheEdit,
  readHoursForm,
  toGoogleHours,
  type FicheEdit,
} from "@/lib/google/fiche-edit";

const GOOGLE = {
  title: "Le Soleil d'Or",
  storefrontAddress: { addressLines: ["1 rue X"], postalCode: "75001", locality: "Paris" },
  categories: { primaryCategory: { displayName: "Restaurant" }, additionalCategories: [{ displayName: "Bar" }] },
  profile: { description: "Brasserie parisienne" },
  phoneNumbers: { primaryPhone: "01 23 45 67 89" },
  websiteUri: "https://soleil.example",
  regularHours: {
    periods: [
      { openDay: "MONDAY", openTime: { hours: 19 }, closeDay: "MONDAY", closeTime: { hours: 23 } },
      { openDay: "MONDAY", openTime: { hours: 12 }, closeDay: "MONDAY", closeTime: { hours: 14, minutes: 30 } },
      { openDay: "SATURDAY", openTime: { hours: 18 }, closeDay: "SUNDAY", closeTime: { hours: 2 } },
      { openDay: "SUNDAY", openTime: { hours: 12 }, closeDay: "SUNDAY", closeTime: { hours: 24 } },
    ],
  },
};

describe("fiche Google modifiable (v0.304)", () => {
  it("lit la fiche : infos, horaires triés, fermeture après minuit et à minuit", () => {
    const f = mapFicheEdit(GOOGLE);
    expect(f).toMatchObject({
      title: "Le Soleil d'Or",
      address: "1 rue X, 75001 Paris",
      categories: ["Restaurant", "Bar"],
      description: "Brasserie parisienne",
      phone: "01 23 45 67 89",
      website: "https://soleil.example",
      hasHours: true,
    });
    expect(f.hours.MONDAY).toEqual([
      { open: "12:00", close: "14:30" },
      { open: "19:00", close: "23:00" },
    ]);
    expect(f.hours.SATURDAY).toEqual([{ open: "18:00", close: "02:00" }]);
    expect(f.hours.SUNDAY).toEqual([{ open: "12:00", close: "00:00" }]);
    expect(f.hours.TUESDAY).toEqual([]);
  });

  it("aller-retour des horaires : lendemain pour une fermeture après minuit, 24:00 pour minuit", () => {
    const w = fromGoogleHours(GOOGLE.regularHours);
    const g = toGoogleHours(w);
    expect(g.periods).toContainEqual({
      openDay: "SATURDAY",
      openTime: { hours: 18 },
      closeDay: "SUNDAY",
      closeTime: { hours: 2 },
    });
    expect(g.periods).toContainEqual({
      openDay: "SUNDAY",
      openTime: { hours: 12 },
      closeDay: "SUNDAY",
      closeTime: { hours: 24 },
    });
    expect(g.periods).toContainEqual({
      openDay: "MONDAY",
      openTime: { hours: 12 },
      closeDay: "MONDAY",
      closeTime: { hours: 14, minutes: 30 },
    });
    expect(fromGoogleHours(g)).toEqual(w);
  });

  it("formulaire : plages vides ignorées, plage à moitié remplie refusée", () => {
    const form: Record<string, string> = {
      h_MONDAY_0_o: "12:00",
      h_MONDAY_0_c: "14:30",
      h_FRIDAY_1_o: "19:00",
      h_FRIDAY_1_c: "23:30",
    };
    const w = readHoursForm((k) => form[k] ?? "");
    expect(w.MONDAY).toEqual([{ open: "12:00", close: "14:30" }]);
    expect(w.FRIDAY).toEqual([{ open: "19:00", close: "23:30" }]);
    expect(() => readHoursForm((k) => (k === "h_TUESDAY_0_o" ? "12:00" : ""))).toThrow(/Mardi/);
    expect(() => readHoursForm((k) => (k === "h_TUESDAY_0_o" || k === "h_TUESDAY_0_c" ? "12:00" : ""))).toThrow(
      /identiques/,
    );
  });

  it("envoi : seulement les champs modifiés, rien si rien n'a changé", () => {
    const cur: FicheEdit = mapFicheEdit(GOOGLE);
    expect(
      buildFichePatch(cur, {
        description: "Brasserie parisienne ",
        phone: "01 23 45 67 89",
        website: "https://soleil.example",
        hours: cur.hours,
      }),
    ).toBeNull();
    const p = buildFichePatch(cur, {
      description: "Nouvelle description",
      hours: { ...cur.hours, TUESDAY: [{ open: "12:00", close: "15:00" }] },
    })!;
    expect(p.updateMask).toEqual(["profile.description", "regularHours"]);
    expect(p.body.profile).toEqual({ description: "Nouvelle description" });
    expect(() => buildFichePatch(cur, { website: "soleil.example" })).toThrow(/https/);
    expect(() => buildFichePatch(cur, { description: "x".repeat(751) })).toThrow(/750/);
    expect(buildFichePatch({ ...cur, hours: emptyWeek(), hasHours: false }, { hours: emptyWeek() })).toBeNull();
  });

  it("ouverture de plus de 24 h d'affilée : une plage par jour, aucun jour perdu", () => {
    const w = fromGoogleHours({
      periods: [
        { openDay: "SATURDAY", openTime: { hours: 8 }, closeDay: "MONDAY", closeTime: { hours: 20 } },
        { openDay: "WEDNESDAY", openTime: { hours: 18 }, closeDay: "THURSDAY", closeTime: { hours: 2 } },
        { openDay: "THURSDAY", openTime: { hours: 18 }, closeDay: "FRIDAY", closeTime: {} },
      ],
    });
    expect(w.SATURDAY).toEqual([{ open: "08:00", close: "00:00" }]);
    expect(w.SUNDAY).toEqual([{ open: "00:00", close: "00:00" }]);
    expect(w.MONDAY).toEqual([{ open: "00:00", close: "20:00" }]);
    expect(w.WEDNESDAY).toEqual([{ open: "18:00", close: "02:00" }]);
    expect(w.THURSDAY).toEqual([{ open: "18:00", close: "00:00" }]);
    expect(w.FRIDAY).toEqual([]);
  });
});
