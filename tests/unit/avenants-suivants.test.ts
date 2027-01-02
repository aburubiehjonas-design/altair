import { expect, it } from "vitest";
import { amendmentsAfter } from "@/lib/team/hr";

it("donne les changements prévus après une version, dans l'ordre (C02-349)", () => {
  const v = (id: string, amendsId: string | null, startDate: string) => ({ id, amendsId, startDate });
  const all = [
    v("c", "b", "2027-04-01"),
    v("a", null, "2026-01-05"),
    v("b", "a", "2027-02-01"),
    v("x", null, "2027-06-01"),
  ];
  expect(amendmentsAfter(all, { id: "a" })).toEqual(["2027-02-01", "2027-04-01"]);
  expect(amendmentsAfter(all, { id: "b" })).toEqual(["2027-04-01"]);
  expect(amendmentsAfter(all, { id: "c" })).toEqual([]);
});
