import { expect, it } from "vitest";
import { staffToPost } from "@/lib/services/team/hour-bank";

it("fin d'année : jours à poser rappelés seulement si la bande d'heures est activée (C02-177)", () => {
  const list = [
    { id: "a", daysToPost: 1.5 },
    { id: "b", daysToPost: 0 },
  ];
  const ids = (o: { on?: boolean; past?: boolean; today?: string }) =>
    staffToPost(list, { on: true, past: false, today: "2026-12-20", ...o }).map((e) => e.id);
  expect(ids({})).toEqual(["a"]);
  expect(ids({ on: false })).toEqual([]);
  expect(ids({ past: true })).toEqual([]);
  expect(ids({ today: "2026-06-15" })).toEqual([]);
});
