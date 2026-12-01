import { describe, expect, it } from "vitest";
import { checkGeofence, distanceMeters, formatDistance, parseCoordinate, validLatLng } from "@/lib/team/geofence";
import { shiftSnapshot, swapOverlap } from "@/lib/team/swaps";

// Coordonnées fictives (centre de Paris), sans lien avec un établissement réel.
const ZONE = { lat: 48.8566, lng: 2.3522, radiusM: 150 };

describe("zone de pointage", () => {
  it("distance de haversine au mètre près", () => {
    expect(distanceMeters(ZONE, ZONE)).toBe(0);
    // 0,001° de latitude ≈ 111 m.
    expect(distanceMeters(ZONE, { lat: 48.8576, lng: 2.3522 })).toBe(111);
    // Paris → Lyon ≈ 392 km.
    const d = distanceMeters(ZONE, { lat: 45.764, lng: 4.8357 });
    expect(d).toBeGreaterThan(390_000);
    expect(d).toBeLessThan(394_000);
  });

  it("dans la zone, au bord avec l'imprécision, hors zone", () => {
    expect(checkGeofence(ZONE, { lat: 48.8567, lng: 2.3523, accuracy: 12 })).toMatchObject({ ok: true, distanceM: 13, accuracyM: 12 });
    // 167 m du centre, ± 40 m : accepté (150 + 40).
    expect(checkGeofence(ZONE, { lat: 48.8581, lng: 2.3522, accuracy: 40 }).ok).toBe(true);
    // Même point, ± 5 m : refusé.
    const out = checkGeofence(ZONE, { lat: 48.8581, lng: 2.3522, accuracy: 5 });
    expect(out).toMatchObject({ ok: false, reason: "outside", distanceM: 167 });
    if (!out.ok) expect(out.message).toMatch(/167 m de l'établissement/);
    // L'imprécision ne compte que jusqu'à 100 m : à 400 m avec ± 300 m, refusé.
    expect(checkGeofence(ZONE, { lat: 48.8602, lng: 2.3522, accuracy: 300 }).ok).toBe(false);
  });

  it("sans position ou trop imprécise : refusé", () => {
    expect(checkGeofence(ZONE, null)).toMatchObject({ ok: false, reason: "no_position" });
    expect(checkGeofence(ZONE, { lat: Number.NaN, lng: 2, accuracy: 10 })).toMatchObject({ ok: false, reason: "no_position" });
    expect(checkGeofence(ZONE, { lat: 0, lng: 0, accuracy: 10 })).toMatchObject({ ok: false, reason: "no_position" });
    expect(checkGeofence(ZONE, { lat: 48.8566, lng: 2.3522, accuracy: 900 })).toMatchObject({ ok: false, reason: "imprecise", accuracyM: 900 });
  });

  it("saisie des coordonnées et affichage", () => {
    expect(parseCoordinate("48,856600", "lat")).toBe(48.8566);
    expect(parseCoordinate(" 2.3522 ", "lng")).toBe(2.3522);
    expect(parseCoordinate("91", "lat")).toBeNull();
    expect(parseCoordinate("181", "lng")).toBeNull();
    expect(parseCoordinate("abc", "lat")).toBeNull();
    expect(parseCoordinate("", "lat")).toBeNull();
    expect(validLatLng({ lat: 48.8, lng: 2.3 })).toBe(true);
    expect(formatDistance(87)).toBe("87 m");
    expect(formatDistance(2350)).toBe("2,4 km");
  });
});

describe("échanges de shift : règles", () => {
  const s = (date: string, startTime: string, endTime: string) => ({ date, startTime, endTime });
  it("chevauchements, passages de minuit et shifts bout à bout", () => {
    expect(swapOverlap(s("2026-12-01", "10:00", "15:00"), s("2026-12-01", "14:00", "18:00"))).toBe(true);
    expect(swapOverlap(s("2026-12-01", "10:00", "15:00"), s("2026-12-01", "15:00", "18:00"))).toBe(false);
    expect(swapOverlap(s("2026-12-01", "18:00", "01:00"), s("2026-12-02", "00:30", "03:00"))).toBe(true);
    expect(swapOverlap(s("2026-12-01", "18:00", "23:00"), s("2026-12-02", "18:00", "23:00"))).toBe(false);
  });
  it("empreinte : date, horaires, pause", () => {
    expect(shiftSnapshot({ date: "2026-12-01", startTime: "10:00:00", endTime: "15:00", breakMinutes: 30 })).toBe("2026-12-01|10:00|15:00|30");
  });
});
