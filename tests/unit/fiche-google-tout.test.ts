/** Fiche Google entière (v0.633.1) : lecture des nouvelles parties, rien d'envoyé sans changement, règles Google respectées. */
import { describe, expect, it } from "vitest";
import {
  buildAttributesPatch,
  buildFichePatch,
  mapAttributeDefs,
  mapAttributeValues,
  mapFicheEdit,
} from "@/lib/google/fiche-edit";

const g = mapFicheEdit({
  title: "Le Bistrot",
  storefrontAddress: { regionCode: "FR", addressLines: ["2 rue Y"], postalCode: "75002", locality: "Paris" },
  categories: {
    primaryCategory: { name: "categories/gcid:bistro", displayName: "Bistrot" },
    additionalCategories: [{ name: "categories/gcid:bar", displayName: "Bar" }],
  },
  phoneNumbers: { primaryPhone: "01", additionalPhones: ["06"] },
  regularHours: {
    periods: [{ openDay: "MONDAY", openTime: { hours: 12 }, closeDay: "MONDAY", closeTime: { hours: 14 } }],
  },
  specialHours: {
    specialHourPeriods: [
      { startDate: { year: 2026, month: 12, day: 31 }, openTime: { hours: 19 }, closeTime: { hours: 24 } },
      { startDate: { year: 2026, month: 12, day: 25 }, closed: true },
    ],
  },
  openInfo: { status: "OPEN", openingDate: { year: 2021, month: 6 } },
  labels: ["a"],
  metadata: { hasPendingEdits: true },
});

describe("fiche Google entière", () => {
  it("lit nom, adresse, catégories, téléphones, horaires exceptionnels, statut, libellés, contrôle en cours", () => {
    expect(g.addressParts).toEqual({ lines: ["2 rue Y"], postalCode: "75002", locality: "Paris", regionCode: "FR" });
    expect(g.categoryRefs.primary).toEqual({ name: "categories/gcid:bistro", displayName: "Bistrot" });
    expect(g.additionalPhones).toEqual(["06"]);
    expect(g.specialHours).toEqual([
      { date: "2026-12-25", closed: true, open: "", close: "" },
      { date: "2026-12-31", closed: false, open: "19:00", close: "00:00" },
    ]);
    expect(g.openingDate).toBe("2021-06");
    expect(g.pendingEdits).toBe(true);
  });

  it("mêmes valeurs renvoyées = rien envoyé (y compris catégories, adresse, horaires exceptionnels)", () => {
    expect(
      buildFichePatch(g, {
        title: "Le Bistrot",
        address: { lines: ["2 rue Y", ""], postalCode: "75002", locality: "Paris", regionCode: "fr" },
        categories: { primary: "categories/gcid:bistro", additional: ["categories/gcid:bar"] },
        phone: "01",
        additionalPhones: ["06", ""],
        specialHours: [
          { date: "2026-12-31", closed: false, open: "19:00", close: "00:00" },
          { date: "2026-12-25", closed: true, open: "", close: "" },
          { date: "", closed: false, open: "", close: "" },
        ],
        openInfo: { status: "OPEN", openingDate: "2021-06" },
        labels: ["a"],
      }),
    ).toBeNull();
  });

  it("refuse un nom vide, une adresse incomplète, une date fausse, 3 téléphones secondaires", () => {
    expect(() => buildFichePatch(g, { title: " " })).toThrow(/obligatoire/);
    expect(() =>
      buildFichePatch(g, { address: { lines: ["1 rue"], postalCode: "", locality: "Paris", regionCode: "FR" } }),
    ).toThrow(/obligatoires/);
    expect(() => buildFichePatch(g, { openInfo: { status: "OPEN", openingDate: "21/06/2021" } })).toThrow(/Date/);
    expect(() => buildFichePatch(g, { additionalPhones: ["1", "2", "3"] })).toThrow(/2 au plus/);
  });

  it("attributs : obsolètes ignorés, URL en https seulement, valeur inconnue refusée, inchangé = rien", () => {
    const defs = mapAttributeDefs({
      attributeMetadata: [
        { parent: "attributes/has_wi_fi", valueType: "BOOL", displayName: "Wi-Fi" },
        { parent: "attributes/wifi", valueType: "ENUM", valueMetadata: [{ value: "free", displayName: "Gratuit" }] },
        { parent: "attributes/url_menu", valueType: "URL" },
        { parent: "attributes/old", valueType: "BOOL", deprecated: true },
      ],
    });
    expect(defs.map((d) => d.name)).toEqual(["attributes/has_wi_fi", "attributes/wifi", "attributes/url_menu"]);
    const cur = mapAttributeValues({
      attributes: [{ name: "attributes/has_wi_fi", valueType: "BOOL", values: [true] }],
    });
    expect(buildAttributesPatch(defs, cur, { "attributes/has_wi_fi": true })).toBeNull();
    expect(() => buildAttributesPatch(defs, cur, { "attributes/url_menu": ["http://x"] })).toThrow(/https/);
    expect(() => buildAttributesPatch(defs, cur, { "attributes/wifi": "paid" })).toThrow(/inconnue/);
    expect(() => buildAttributesPatch(defs, cur, { "attributes/old": true })).toThrow(/inconnu/);
    expect(buildAttributesPatch(defs, cur, { "attributes/wifi": "free" })).toEqual({
      attributes: [{ name: "attributes/wifi", values: ["free"] }],
      mask: ["attributes/wifi"],
    });
  });

  it("attributs : une ancienne valeur gardée par Google n'empêche pas d'en changer une autre", () => {
    const defs = mapAttributeDefs({
      attributeMetadata: [
        { parent: "attributes/url_x", valueType: "URL", displayName: "Lien" },
        {
          parent: "attributes/pay",
          valueType: "REPEATED_ENUM",
          displayName: "Paiement",
          valueMetadata: [{ value: "nfc" }],
        },
      ],
    });
    const cur = { "attributes/url_x": ["http://vieux.example"], "attributes/pay": ["retire"] };
    expect(buildAttributesPatch(defs, cur, { ...cur })).toBeNull();
    expect(buildAttributesPatch(defs, cur, { ...cur, "attributes/pay": ["nfc", "retire"] })).toEqual({
      mask: ["attributes/pay"],
      attributes: [{ name: "attributes/pay", repeatedEnumValue: { setValues: ["nfc", "retire"] } }],
    });
    // Liste vide et « non renseigné » sont la même chose.
    expect(buildAttributesPatch(defs, {}, { "attributes/pay": [] })).toBeNull();
  });
});
