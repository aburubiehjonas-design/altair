import { describe, expect, it } from "vitest";
import { chooseDayMinutes, clockUnfinished } from "@/lib/team/day-hours";

/** Pointeuse, tour 33 : une journée pointée sans heures comptées est toujours signalée avant la paie. */
const ev = (list: string, status = "ok") =>
  list.split(" ").map((x) => {
    const [kind, hour] = x.split("@");
    return { kind: kind!, at: new Date(`2026-11-05T${hour}:00:00+01:00`), status };
  });

describe("clockUnfinished", () => {
  it.each([
    ["départ du midi oublié, soir complet", "in@10 in@18 out@23", true],
    ["départ du soir oublié", "in@10 out@15 in@18", true],
    ["pause sans départ", "in@10 break_start@12", true],
    ["départ sans arrivée", "out@15", true],
    ["journée complète", "in@10 out@15 in@18 out@23", false],
  ])("%s", (_, list, expected) => {
    const events = ev(list);
    expect(clockUnfinished(events)).toBe(expected);
    expect(chooseDayMinutes([], events, { plannedFallback: "any" }).minutes === 0).toBe(expected);
  });

  it.each(["in@10 out@15 out@23", "out@15 in@18 out@23"])(
    "tour 34, une arrivée manque, une partie compte : %s",
    (list) => {
      expect(chooseDayMinutes([], ev(list), { plannedFallback: "any" }).minutes).toBe(300);
      expect(clockUnfinished(ev(list))).toBe(true);
    },
  );

  it("sans pointage, ou en attente d'acceptation : rien ici, la paie le dit autrement", () => {
    expect(clockUnfinished([])).toBe(false);
    expect(clockUnfinished(ev("in@10", "a_valider"))).toBe(false);
  });
});
