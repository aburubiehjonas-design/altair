import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { objectifsAffiches } from "@/lib/finance/planning-objectives";

it("les objectifs lus s'écrivent comme les cases (C07-091)", () => {
  const vide = {
    targetWeeklySalesHt: null,
    maxWeeklyCost: null,
    maxWeeklyHours: null,
    targetMonthlySalesHt: null,
    maxMonthlyCost: null,
    maxMonthlyHours: null,
    minProductivityHt: null,
  };
  expect(objectifsAffiches({ ...vide, maxCostPct: "33.50", maxWeeklyHours: "200.00" })).toMatchObject({
    maxCostPct: "33,50",
    maxWeeklyHours: "200",
    maxWeeklyCost: "",
  });
});

it.each([
  ["src/app/(app)/stocks/rotation/page.tsx", "src/app/(app)/stocks/rotation/actions.ts"],
  ["src/app/(app)/rh/objectifs/page.tsx", "src/app/(app)/planning/strip-actions.ts"],
])("%s joint les valeurs lues et l'action les relit", (page, action) => {
  expect(readFileSync(page, "utf8")).toContain("lus={{");
  expect(readFileSync(action, "utf8")).toContain("champsInchanges(f)");
});
