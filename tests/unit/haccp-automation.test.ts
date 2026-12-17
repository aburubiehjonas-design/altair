import { describe, expect, it } from "vitest";
import {
  assignCleaning,
  bearerToken,
  hashSensorToken,
  keepSensorReading,
  newSensorToken,
  onShiftAt,
  previousDay,
  sensorMeasuredAt,
  sensorSilent,
} from "@/lib/haccp/automation";

const at = (iso: string) => new Date(iso);

describe("sondes : règles", () => {
  it("jeton aléatoire, empreinte stable, en-tête Bearer lu strictement", () => {
    const a = newSensorToken(),
      b = newSensorToken();
    expect(a.token).not.toBe(b.token);
    expect(a.hash).toBe(hashSensorToken(a.token));
    expect(a.hint).toBe(a.token.slice(-4));
    expect(bearerToken(`Bearer ${a.token}`)).toBe(a.token);
    expect(bearerToken(a.token)).toBeNull();
    expect(bearerToken("Bearer autre")).toBeNull();
    expect(bearerToken(null)).toBeNull();
  });
  it("garde toute mesure hors plage, la première, le retour dans la plage, sinon une par intervalle", () => {
    const t = at("2026-11-30T10:00:00Z");
    expect(
      keepSensorReading({ conform: false, lastKept: { at: t, conform: false }, at: t, keepEveryMinutes: 15 }),
    ).toBe(true);
    expect(keepSensorReading({ conform: true, lastKept: null, at: t, keepEveryMinutes: 15 })).toBe(true);
    expect(
      keepSensorReading({
        conform: true,
        lastKept: { at: t, conform: false },
        at: at("2026-11-30T10:01:00Z"),
        keepEveryMinutes: 15,
      }),
    ).toBe(true);
    expect(
      keepSensorReading({
        conform: true,
        lastKept: { at: t, conform: true },
        at: at("2026-11-30T10:14:00Z"),
        keepEveryMinutes: 15,
      }),
    ).toBe(false);
    expect(
      keepSensorReading({
        conform: true,
        lastKept: { at: t, conform: true },
        at: at("2026-11-30T10:15:00Z"),
        keepEveryMinutes: 15,
      }),
    ).toBe(true);
  });
  it("sonde muette après 2 h sans mesure (ou jamais vue 2 h après sa création)", () => {
    const now = at("2026-11-30T12:00:00Z");
    expect(sensorSilent(at("2026-11-30T10:30:00Z"), at("2026-11-01T00:00:00Z"), now)).toBe(false);
    expect(sensorSilent(at("2026-11-30T10:00:00Z"), at("2026-11-01T00:00:00Z"), now)).toBe(true);
    expect(sensorSilent(null, at("2026-11-30T11:00:00Z"), now)).toBe(false);
  });
  it("date de mesure : absente = maintenant ; refusée si future ou de plus de 24 h", () => {
    const now = at("2026-11-30T12:00:00Z");
    expect(sensorMeasuredAt(undefined, now)).toBe(now);
    expect(sensorMeasuredAt("2026-11-30T11:00:00Z", now).toISOString()).toBe("2026-11-30T11:00:00.000Z");
    expect(() => sensorMeasuredAt("2026-11-30T13:00:00Z", now)).toThrow(/futur/);
    expect(() => sensorMeasuredAt("2026-11-29T11:00:00Z", now)).toThrow(/24 h/);
    expect(() => sensorMeasuredAt("hier", now)).toThrow(/ISO/);
    expect(() => sensorMeasuredAt(12, now)).toThrow(/ISO/);
  });
});

describe("nettoyage réparti d'après le planning", () => {
  const p = (id: string, team: string, start: string, end: string) => ({
    employeeId: id,
    userId: null,
    name: id,
    team,
    start,
    end,
  });
  const t = (id: string, dueBy: string | null = null) => ({ id, name: id, zone: "Cuisine", frequency: "jour", dueBy });
  it("cuisine et plonge d'abord, tour de rôle équilibré", () => {
    const m = assignCleaning(
      [t("a"), t("b"), t("c"), t("d")],
      [
        p("salle", "Salle", "09:00", "15:00"),
        p("lina", "Cuisine", "08:00", "15:00"),
        p("noe", "Plonge", "10:00", "16:00"),
      ],
    );
    const who = [...m.values()].map((x) => x!.employeeId);
    expect(who.filter((x) => x === "lina")).toHaveLength(2);
    expect(who.filter((x) => x === "noe")).toHaveLength(2);
    expect(who).not.toContain("salle");
  });
  it("heure limite : une personne présente à cette heure ; personne au planning : non attribué", () => {
    const m = assignCleaning(
      [t("soir", "22:00")],
      [p("matin", "Cuisine", "07:00", "15:00"), p("soir", "Cuisine", "17:00", "23:30")],
    );
    expect(m.get("soir")!.employeeId).toBe("soir");
    expect(assignCleaning([t("x")], []).get("x")).toBeNull();
    expect(onShiftAt({ start: "18:00", end: "01:00" }, "00:30")).toBe(true);
    expect(onShiftAt({ start: "18:00", end: "01:00" }, "12:00")).toBe(false);
  });
  it("jour précédent", () => {
    expect(previousDay("2026-12-01")).toBe("2026-11-30");
    expect(previousDay("2026-03-30")).toBe("2026-03-29");
  });
});
