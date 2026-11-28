import { describe, expect, it } from "vitest";
import { sinceLabel, tableState, walkInEnd } from "@/lib/reservations/live";

const at = (hhmm: string) => new Date(`2026-12-05T${hhmm}:00Z`);
const b = (id: string, status: string, start: string, end: string, arrived: string | null = null) => ({ id, status, startsAt: at(start), endsAt: at(end), arrivedAt: arrived ? at(arrived) : null });

describe("service en direct : état des tables", () => {
  it("libre, réservée plus tard, attendue, en retard, occupée", () => {
    expect(tableState([], at("19:00")).state).toBe("libre");
    const later = [b("a", "confirmee", "21:00", "23:00")];
    expect(tableState(later, at("19:00"))).toMatchObject({ state: "reservee", current: null, freeUntil: at("21:00") });
    expect(tableState(later, at("20:20")).state).toBe("attendue");
    expect(tableState(later, at("21:10")).state).toBe("attendue");
    expect(tableState(later, at("21:16")).state).toBe("retard");
    expect(tableState([b("s", "arrivee", "19:00", "21:00", "19:05"), ...later], at("20:00"))).toMatchObject({ state: "occupee", current: { id: "s" }, next: { id: "a" } });
  });
  it("ignore les réservations parties, annulées ou terminées dans le temps", () => {
    expect(tableState([b("a", "terminee", "19:00", "21:00"), b("c", "annulee", "20:00", "22:00")], at("20:00")).state).toBe("libre");
    expect(tableState([b("a", "confirmee", "12:00", "13:30")], at("14:00")).state).toBe("libre");
  });
  it("durée d'un client sans réservation raccourcie avant la réservation suivante", () => {
    expect(walkInEnd(at("19:00"), 90, null)).toEqual(at("20:30"));
    expect(walkInEnd(at("19:00"), 90, at("21:00"))).toEqual(at("20:30"));
    expect(walkInEnd(at("19:00"), 90, at("20:00"))).toEqual(at("20:00"));
    expect(walkInEnd(at("19:45"), 90, at("20:00"))).toBeNull();
  });
  it("durée écoulée lisible", () => {
    expect(sinceLabel(at("19:00"), at("19:42"))).toBe("42 min");
    expect(sinceLabel(at("19:00"), at("20:05"))).toBe("1 h 05");
  });
});
