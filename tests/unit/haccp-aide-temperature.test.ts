import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { AideTemperature } from "@/components/haccp/aide-temperature";
import { SaisieTemperature } from "@/app/(app)/haccp/receptions/reception-form-champs";
import { typedTemperature } from "@/components/haccp/temperature-input";

const aide = (value: string, max: string | null) =>
  renderToStaticMarkup(createElement(AideTemperature, { value, min: null, max }));

it("réception : signe ou virgule oubliés, dits avant de refuser la livraison (tour 155)", () => {
  expect(aide("18", "-18")).toContain("data-temp-sign-hint");
  expect(aide("35", "4")).toContain("3,5");
  for (const [v, max] of [
    ["-18", "-18"],
    ["12", "4"],
    ["35", null],
    ["", "-18"],
  ] as const)
    expect(aide(v, max)).toBe("");
});

it("un surgelé garde son « − » quand la valeur est effacée puis retapée", () => {
  expect(typedTemperature("2", typedTemperature("", { neg: true, digits: "18" }, true), true).neg).toBe(true);
  const html = renderToStaticMarkup(
    createElement(SaisieTemperature, {
      t: { neg: false, digits: "18" },
      set: () => {},
      start: -180,
      id: "x",
      aria: "Surgelés",
      invalid: true,
      max: "-18",
    }),
  );
  expect(html).toContain("data-temp-sign-hint");
});
