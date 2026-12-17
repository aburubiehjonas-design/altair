import { describe, expect, it } from "vitest";
import { dayIcon, degrees, iconOf, nearestStation, parseMetnoForecast, placeKey, rainLabel } from "@/lib/weather/parse";
import { parseGeocodePoint } from "@/lib/structure/address-directory";
import { establishmentAddress } from "@/lib/services/steering/weather";

/** Série Locationforecast : horaire le 14/12 (UTC 00 → 23), puis toutes les 6 h. */
function series() {
  const ts: unknown[] = [];
  for (let h = 0; h < 24; h++) {
    const t = `2026-12-14T${String(h).padStart(2, "0")}:00:00Z`;
    ts.push({
      time: t,
      data: {
        instant: { details: { air_temperature: 2 + h / 3 } },
        next_1_hours: {
          summary: { symbol_code: h === 13 ? "lightrain" : "partlycloudy_day" },
          details: { precipitation_amount: h === 13 ? 1.5 : 0 },
        },
        next_6_hours: { summary: { symbol_code: "cloudy" }, details: { precipitation_amount: 9 } },
      },
    });
  }
  for (const [d, h] of [
    ["15", "00"],
    ["15", "06"],
    ["15", "12"],
    ["15", "18"],
    ["16", "00"],
  ] as const) {
    ts.push({
      time: `2026-12-${d}T${h}:00:00Z`,
      data: {
        instant: { details: { air_temperature: h === "12" ? 9.6 : 3.2 } },
        next_6_hours: {
          summary: { symbol_code: h === "12" ? "clearsky_day" : "fair_night" },
          details: { precipitation_amount: 0.5 },
        },
      },
    });
  }
  return { type: "Feature", properties: { timeseries: ts } };
}

describe("météo du planning : lecture MET Norway", () => {
  it("regroupe par jour de Paris : mini, maxi, pluie sans double compte, pictogramme le plus marquant", () => {
    const days = parseMetnoForecast(series(), "2026-12-14");
    const d14 = days.find((d) => d.date === "2026-12-14")!;
    expect(d14.tMin).toBe("2.0"); // 00 h UTC = 1 h à Paris
    expect(d14.symbol).toBe("lightrain");
    // Pluie horaire seulement (1,5 mm), jamais les blocs de 6 h qui se chevauchent.
    expect(d14.rainMm).toBe("1.5");
    const d15 = days.find((d) => d.date === "2026-12-15")!;
    expect(d15.tMax).toBe("9.7"); // 23 h UTC le 14 = minuit à Paris le 15
    expect(d15.symbol).toBe("clearsky_day");
    expect(d15.rainMm).toBe("2.0");
    // Le 16 n'a qu'un relevé : ignoré (jour incomplet).
    expect(days.find((d) => d.date === "2026-12-16")).toBeUndefined();
  });
  it("ignore les jours passés et une réponse illisible", () => {
    expect(parseMetnoForecast(series(), "2026-12-15").map((d) => d.date)).toEqual(["2026-12-15"]);
    expect(parseMetnoForecast({ nope: 1 }, "2026-12-14")).toEqual([]);
    expect(parseMetnoForecast(null, "2026-12-14")).toEqual([]);
  });
  it("pictogrammes, degrés, pluie et clé de lieu à 4 décimales", () => {
    expect(iconOf("heavyrainshowers_night")).toBe("pluie");
    expect(iconOf("lightssleetshowersandthunder_day")).toBe("orage");
    expect(iconOf("fair_day")).toBe("soleil");
    expect(iconOf("partlycloudy_polartwilight")).toBe("eclaircies");
    expect(iconOf("inconnu")).toBeNull();
    expect(degrees("-0.4")).toBe("0°");
    expect(degrees("11.6")).toBe("12°");
    expect(degrees(null)).toBeNull();
    expect(rainLabel("0.6")).toBeNull();
    expect(rainLabel("3.6")).toBe("4 mm");
    expect(placeKey(48.856614, 2.3522219)).toBe("48.8566,2.3522");
    expect(placeKey(NaN, 2)).toBeNull();
    // Jour observé pluvieux sans prévision gardée : pluie ; sec : aucun pictogramme inventé.
    expect(dayIcon({ symbol: null, rainMm: "2.0", kind: "observe" })).toBe("pluie");
    expect(dayIcon({ symbol: null, rainMm: "0.0", kind: "observe" })).toBeNull();
    expect(dayIcon({ symbol: "clearsky_day", rainMm: "5", kind: "observe" })).toBe("pluie");
  });
});

describe("météo du planning : station et adresse", () => {
  it("station Météo-France la plus proche, parmi celles qui mesurent la température", () => {
    const csv = [
      "NUM_POSTE;NOM_USUEL;LAT;LON;ALTI;AAAAMMJJ;RR;QRR;TN;QTN;TX;QTX",
      "75114001;PARIS-MONTSOURIS;48.821667;2.337833;75;20261212;0;1;3.1;1;8.2;1",
      "75116008;PARIS-LONGCHAMP;48.854667;2.233833;30;20261212;0;1;;;;",
      "75107005;TOUR EIFFEL;48.858333;2.294167;330;20261212;0;1;2.0;1;6.0;1",
    ].join("\n");
    // Louvre : Longchamp ne mesure pas la température, la tour Eiffel est plus proche que Montsouris.
    expect(nearestStation(csv, 48.8606, 2.3376)).toMatchObject({ station: "75107005", name: "TOUR EIFFEL" });
    expect(nearestStation("NUM_POSTE;AAAAMMJJ;TX\n1;20261212;3", 48, 2)).toBeNull();
  });
  it("adresse de l'établissement et position du géocodage", () => {
    expect(establishmentAddress({ addressLine: "12 rue de la Paix", postalCode: "75002", city: "Paris" })).toBe(
      "12 rue de la Paix, 75002 Paris",
    );
    expect(establishmentAddress({ addressLine: "12 rue de la Paix", postalCode: null, city: null })).toBeNull();
    expect(
      parseGeocodePoint({
        features: [
          {
            geometry: { coordinates: [2.3317, 48.8687] },
            properties: { score: 0.93, context: "75, Paris, Île-de-France", label: "12 Rue de la Paix 75002 Paris" },
          },
        ],
      }),
    ).toEqual({ lat: 48.8687, lng: 2.3317, department: "75", label: "12 Rue de la Paix 75002 Paris" });
    expect(
      parseGeocodePoint({ features: [{ geometry: { coordinates: [2, 48] }, properties: { score: 0.2 } }] }),
    ).toBeNull();
    expect(parseGeocodePoint({ features: [] })).toBeNull();
  });
});
