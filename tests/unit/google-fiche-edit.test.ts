import { describe, expect, it } from "vitest";
import {
  buildFichePatch,
  emptyWeek,
  fichePart,
  fromGoogleHours,
  mapFicheEdit,
  overlappingDay,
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

describe("audit 360°, lot 10 : fiche envoyée sans erreur ni écrasement", () => {
  const cur = mapFicheEdit(GOOGLE);
  const closed = (date: string) => ({ date, closed: true, open: "", close: "" });
  const open = (date: string, from: string, to: string) => ({ date, closed: false, open: from, close: to });

  it("date impossible refusée (31 avril, 29 février d'une année ordinaire)", () => {
    for (const d of ["2027-04-31", "2027-02-29", "2027-13-01"])
      expect(() => buildFichePatch(cur, { specialHours: [closed(d)] }), d).toThrow(/Date invalide/);
    expect(buildFichePatch(cur, { specialHours: [closed("2028-02-29")] })!.updateMask).toEqual(["specialHours"]);
    expect(() => buildFichePatch(cur, { openInfo: { status: "OPEN", openingDate: "2021-06-31" } })).toThrow(
      /Date invalide/,
    );
  });

  it("plages qui se chevauchent : jour nommé, y compris une nuit sur le lendemain", () => {
    const w = (h: Partial<ReturnType<typeof emptyWeek>>) => ({ ...emptyWeek(), ...h });
    const s = (from: string, to: string) => ({ open: from, close: to });
    expect(overlappingDay(w({ MONDAY: [s("12:00", "15:00"), s("14:00", "22:00")] }))).toBe("MONDAY");
    expect(overlappingDay(w({ SUNDAY: [s("18:00", "02:00")], MONDAY: [s("01:00", "05:00")] }))).toBe("SUNDAY");
    expect(
      overlappingDay(w({ MONDAY: [s("12:00", "15:00"), s("15:00", "00:00")], TUESDAY: [s("00:00", "00:00")] })),
    ).toBe(null);
    expect(overlappingDay(cur.hours)).toBeNull();
    expect(() => buildFichePatch(cur, { hours: w({ FRIDAY: [s("12:00", "15:00"), s("14:00", "22:00")] }) })).toThrow(
      /Vendredi : deux plages se chevauchent/,
    );
  });

  it("même jour exceptionnel deux fois : refusé, sauf deux plages distinctes", () => {
    const d = "2027-01-02";
    expect(() => buildFichePatch(cur, { specialHours: [closed(d), open(d, "12:00", "14:00")] })).toThrow(/deux fois/);
    expect(() =>
      buildFichePatch(cur, { specialHours: [open(d, "12:00", "16:00"), open(d, "15:00", "23:00")] }),
    ).toThrow(/deux fois/);
    expect(
      buildFichePatch(cur, { specialHours: [open(d, "12:00", "14:00"), open(d, "19:00", "23:00")] })!.updateMask,
    ).toEqual(["specialHours"]);
  });

  it("réveillon qui déborde sur l'ouverture du lendemain : refusé avec le jour nommé (tour 115)", () => {
    const day = (date: string, open: string, close: string) => ({ date, closed: false, open, close });
    const eve = day("2026-12-31", "18:00", "04:00");
    expect(() => buildFichePatch(cur, { specialHours: [eve, day("2027-01-01", "02:00", "14:00")] })).toThrow(
      /2026-12-31.*déborde.*02:00/,
    );
    for (const next of [day("2027-01-01", "12:00", "14:00"), { date: "2027-01-01", closed: true, open: "", close: "" }])
      expect(buildFichePatch(cur, { specialHours: [eve, next] })?.updateMask).toEqual(["specialHours"]);
  });

  it("fermeture sur deux jours lue en entier : le second jour n'est pas perdu", () => {
    const f = mapFicheEdit({
      ...GOOGLE,
      specialHours: {
        specialHourPeriods: [
          { startDate: { year: 2026, month: 12, day: 31 }, endDate: { year: 2027, month: 1, day: 1 }, closed: true },
        ],
      },
    });
    expect(f.specialHours.map((x) => x.date)).toEqual(["2026-12-31", "2027-01-01"]);
    // Rien changé dans le formulaire : rien ne repart chez Google.
    const same = f.specialHours.map(({ date, open: from, close, closed: shut }) => ({
      close,
      open: from,
      closed: shut,
      date,
    }));
    expect(buildFichePatch(f, { specialHours: same })).toBeNull();
  });

  it("retours à la ligne du navigateur : pas une modification", () => {
    const two = { ...cur, description: "Ligne 1\nLigne 2" };
    expect(buildFichePatch(two, { description: "Ligne 1\r\nLigne 2" })).toBeNull();
  });

  it("empreinte de chaque partie : change seulement avec sa partie", () => {
    const other = { ...cur, phone: "01 99 99 99 99" };
    expect(fichePart(other, "phone")).not.toBe(fichePart(cur, "phone"));
    for (const p of [
      "title",
      "address",
      "categories",
      "description",
      "website",
      "hours",
      "specialHours",
      "openInfo",
      "labels",
    ])
      expect(fichePart(other, p), p).toBe(fichePart(cur, p));
    expect(fichePart(cur, "inconnu")).toBeNull();
  });
});
