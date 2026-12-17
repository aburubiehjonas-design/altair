import { describe, expect, it } from "vitest";
import { relocationTables, sinceLabel, tableState, walkInEnd } from "@/lib/reservations/live";

const at = (hhmm: string) => new Date(`2026-12-05T${hhmm}:00Z`);
const b = (id: string, status: string, start: string, end: string, arrived: string | null = null) => ({
  id,
  status,
  startsAt: at(start),
  endsAt: at(end),
  arrivedAt: arrived ? at(arrived) : null,
});

describe("service en direct : état des tables", () => {
  it("libre, réservée plus tard, attendue, en retard, occupée", () => {
    expect(tableState([], at("19:00")).state).toBe("libre");
    const later = [b("a", "confirmee", "21:00", "23:00")];
    expect(tableState(later, at("19:00"))).toMatchObject({ state: "reservee", current: null, freeUntil: at("21:00") });
    expect(tableState(later, at("20:20")).state).toBe("attendue");
    expect(tableState(later, at("21:10")).state).toBe("attendue");
    expect(tableState(later, at("21:16")).state).toBe("retard");
    expect(tableState([b("s", "arrivee", "19:00", "21:00", "19:05"), ...later], at("20:00"))).toMatchObject({
      state: "occupee",
      current: { id: "s" },
      next: { id: "a" },
    });
  });
  it("ignore les réservations parties, annulées ou terminées dans le temps", () => {
    expect(
      tableState([b("a", "terminee", "19:00", "21:00"), b("c", "annulee", "20:00", "22:00")], at("20:00")).state,
    ).toBe("libre");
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

describe("service en direct : client qui reste plus longtemps", () => {
  it("signale la réservation suivante qui arrive sur une table encore occupée", () => {
    const seated = b("s", "arrivee", "19:00", "21:00", "19:05"),
      next = b("a", "confirmee", "21:00", "23:00");
    expect(tableState([seated, next], at("20:00")).clash).toBeNull();
    expect(tableState([seated, next], at("20:20")).clash).toBeNull(); // le client doit partir à 21 h : rien à signaler
    expect(tableState([seated, next], at("20:52")).clash?.id).toBe("a");
    expect(tableState([seated, next], at("21:10")).clash?.id).toBe("a");
    expect(tableState([next], at("20:20")).clash).toBeNull();
  });
  it("propose des tables libres jusqu'à la fin, assez grandes, plus petites d'abord", () => {
    const tb = (id: string, seats: number, state: "libre" | "reservee" | "occupee", next: string | null = null) => ({
      id,
      seats,
      state,
      next: next ? { startsAt: at(next) } : null,
    });
    const tables = [
      tb("6p", 6, "libre"),
      tb("4p", 4, "libre"),
      tb("2p", 2, "libre"),
      tb("tard", 4, "reservee", "23:30"),
      tb("tot", 4, "reservee", "22:00"),
      tb("occ", 8, "occupee"),
    ];
    expect(relocationTables(tables, 4, at("23:00")).map((t) => t.id)).toEqual(["4p", "tard", "6p"]);
    expect(relocationTables(tables, 10, at("23:00"))).toEqual([]);
  });
});
