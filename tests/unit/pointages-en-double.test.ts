import { describe, expect, it } from "vitest";
import { repeatedPending } from "@/lib/team/clock";

const e = (id: string, kind: string, hhmm: string, status = "ok") => ({
  id,
  kind,
  at: new Date(`2026-12-28T${hhmm}:00Z`),
  status,
});
const wait = (id: string, kind: string, hhmm: string) => e(id, kind, hhmm, "a_valider");
const found = (...events: ReturnType<typeof e>[]) => [...repeatedPending(events)];

describe("pointages sans réseau qui en répètent un autre (tour 155)", () => {
  it("arrivée déjà pointée à la borne, avant ou après", () => {
    expect(found(e("a", "in", "10:00"), wait("b", "in", "10:12"), wait("c", "out", "15:00"))).toEqual(["b"]);
    expect(found(wait("a", "in", "09:50"), e("b", "in", "10:00"), e("c", "out", "15:00"))).toEqual(["a"]);
  });
  it("pause et départ en double", () => {
    expect(found(e("a", "in", "10:00"), e("b", "out", "15:00"), wait("c", "out", "15:20"))).toEqual(["c"]);
    expect(found(e("a", "in", "10:00"), wait("b", "break_start", "12:00"), wait("c", "break_start", "12:10"))).toEqual([
      "c",
    ]);
  });
  it("journée entière sans réseau, coupure, départ seul : rien à écarter", () => {
    expect(
      found(
        wait("a", "in", "10:00"),
        wait("b", "break_start", "12:00"),
        wait("c", "break_end", "12:30"),
        wait("d", "out", "15:00"),
        wait("e", "in", "18:00"),
        wait("f", "out", "23:00"),
      ),
    ).toEqual([]);
    expect(found(wait("a", "out", "15:00"))).toEqual([]);
  });
  it("un pointage annulé ne compte pas", () => {
    expect(found(e("a", "in", "10:00", "annule"), wait("b", "in", "10:12"))).toEqual([]);
  });
});
