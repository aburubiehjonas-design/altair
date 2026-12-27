import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CoolingChart, graduations } from "@/app/(app)/haccp/refroidissement/cooling-chart";

const at = (m: number) => new Date(Date.parse("2026-12-24T10:00:00Z") + m * 60_000);
const curve = [
  { at: at(0), temp: "85.0", kind: "debut", note: null, by: null },
  { at: at(70), temp: "8.0", kind: "fin", note: null, by: null },
] as never;

describe("Courbe de refroidissement (C01-236)", () => {
  it("a un dessin pour le téléphone, à sa taille réelle, et un pour l'ordinateur", () => {
    const html = renderToStaticMarkup(
      createElement(CoolingChart, { curve, targetTemp: "10.0", maxMinutes: 120, label: "Courbe" }),
    );
    expect(html).toContain('viewBox="0 0 340 230"');
    expect(html).toContain('viewBox="0 0 640 260"');
    expect(html.match(/font-size="(\d+)"/g)!.every((x) => Number(/\d+/.exec(x)![0]) >= 12)).toBe(true);
  });
  it("la petite courbe ne grandit pas avec une carte de tablette (C01-346)", () => {
    const html = renderToStaticMarkup(
      createElement(CoolingChart, { curve, targetTemp: "10.0", maxMinutes: 120, label: "Courbe", compact: true }),
    );
    expect(html).toMatch(/<figure class="[^"]*max-w-md/);
  });
  it("garde les demi-heures sur 2 h et jamais plus de 7 repères", () => {
    expect(graduations(130)).toEqual([0, 30, 60, 90, 120]);
    for (const m of [200, 600, 2880, 90_000]) expect(graduations(m).length).toBeLessThanOrEqual(7);
  });
});
