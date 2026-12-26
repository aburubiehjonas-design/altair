import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { objectifsAffiches } from "@/lib/finance/planning-objectives";
import { CHAMPS_LUS, champsLus, champsVides } from "@/lib/web/saisie-fusion";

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

it("champsVides : seules les cases remplies à l'ouverture puis vidées sont à retirer (C02-202)", () => {
  const f = new FormData();
  f.set(CHAMPS_LUS, champsLus({ maxCostPct: "25", maxWeeklyHours: "200", maxWeeklyCost: "", minProductivityHt: "60" }));
  f.set("maxCostPct", " ");
  f.set("maxWeeklyHours", "180");
  f.set("maxWeeklyCost", "");
  // Case absente de l'envoi (désactivée) : rien à retirer.
  expect([...champsVides(f)]).toEqual(["maxCostPct"]);
  f.delete(CHAMPS_LUS);
  expect(champsVides(f).size).toBe(0);
});
