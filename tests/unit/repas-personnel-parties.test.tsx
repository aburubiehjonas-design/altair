/** Repas du personnel : un coût inconnu n'est jamais « 0,00 € », un total incomplet le dit (C12-229). */
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { Money } from "@/lib/finance";

vi.mock("@/app/(app)/menus/repas-personnel/actions", () => ({ cancelStaffMealAction: vi.fn() }));
vi.mock("@/app/(app)/haccp/cancel-form", () => ({ CancelForm: () => null }));

import { Recapitulatif, RepasSaisis } from "@/app/(app)/menus/repas-personnel/parties";

type Recap = Parameters<typeof Recapitulatif>[0]["recap"];
const person = {
  key: "a",
  name: "Eva Fictive",
  employeeId: "a",
  meals: 2,
  offered: 2,
  cost: Money.zero(),
  costUnknown: 2,
  paid: Money.zero(),
  benefit: Money.of("4.39"),
  unvalued: 1,
  shiftMeals: 2,
};
const show = (people: Recap["people"], totals: Partial<Recap["totals"]>) =>
  renderToStaticMarkup(
    <Recapitulatif
      month="2026-12"
      today="2026-12-27"
      qs={(m) => m}
      recap={{
        month: "2026-12",
        period: { from: "2026-12-01", to: "2026-12-31" },
        people,
        topDishes: [],
        totals: {
          meals: 2,
          staffMeals: 2,
          offered: 2,
          cost: Money.zero(),
          costUnknown: 2,
          paid: Money.zero(),
          benefit: Money.of("4.39"),
          unvalued: 1,
          ...totals,
        },
      }}
    />,
  ).replace(/[\u00a0\u202f]/g, " ");
const cell = (html: string, label: string) =>
  html
    .split(`data-label="${label}"`)[1]!
    .split("</td>")[0]!
    .replace(/^[^>]*>|<[^>]+>/g, " ");

it("aucun plat n'a de prix : « Donnée manquante » par personne et au total", () => {
  const html = show([person], {});
  expect(cell(html, "Coût")).toContain("Donnée manquante");
  expect(html.split("Coût matière")[1]!.split("</div>")[0]).toContain("Donnée manquante");
});

it("un repas sur deux sans valeur : le montant est affiché avec ce qui manque", () => {
  const text = cell(show([person], {}), "Avantage en nature");
  expect(text).toContain("4,39 €");
  expect(text).toContain("1 repas non valorisé");
  expect(show([{ ...person, unvalued: 2 }], { unvalued: 2, benefit: Money.zero() })).toMatch(
    /Avantage en nature<\/p><p[^>]*>Donnée manquante/,
  );
});

it("personne présente pour ses seuls repas de shift : un tiret, pas « Donnée manquante »", () => {
  const absent = { ...person, meals: 0, offered: 0, costUnknown: 0, unvalued: 0, benefit: Money.zero(), shiftMeals: 3 };
  const html = show([absent], { costUnknown: 0 });
  expect(cell(html, "Avantage en nature")).toContain("—");
  expect(cell(html, "Sur les shifts")).toContain("3");
});

it("le nombre de portions est écrit quand il change le coût", () => {
  const row = (portions: string) =>
    renderToStaticMarkup(
      <RepasSaisis
        canRecord={false}
        rows={[
          {
            id: "r",
            mealDate: "2026-12-01",
            dishLabel: "Plat",
            pricing: "offert",
            amountPaid: "0",
            totalCost: "6",
            portions,
          } as never,
        ]}
      />,
    );
  expect(row("1.00")).not.toContain("portion");
  expect(row("0.50")).toContain("pour 0,5 portion ");
  expect(row("10.00")).toContain("pour 10 portions");
});
