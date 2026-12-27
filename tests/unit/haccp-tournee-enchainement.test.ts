import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { RoundForm, type RoundRow } from "@/app/(app)/haccp/round-form";
import { lirePage } from "../lire-page";

vi.mock("@/app/(app)/haccp/actions", () => ({ submitRoundAction: vi.fn() }));
vi.mock("@/app/(app)/haccp/offline-sync", () => ({
  HACCP_WAIT_MS: 1,
  flushReadings: vi.fn(),
  useRepriseEnvoi: () => () => {},
}));

const frigo = (id: string, x: Partial<RoundRow> = {}): RoundRow => ({
  id,
  name: `Frigo ${id}`,
  location: null,
  min: "0",
  max: "4",
  range: "0 à 4 °C",
  todayCount: 0,
  expected: 2,
  last: null,
  lastConform: null,
  ...x,
});
const html = (rows: RoundRow[]) => renderToStaticMarkup(createElement(RoundForm, { establishmentId: "e", rows }));
const fait = { todayCount: 2, last: "3 °C", lastConform: true };

describe("tournée des températures (appli HACCP, tour 10)", () => {
  it("un frigo déjà relevé et conforme est replié, son champ reste dans le formulaire", () => {
    const h = html([frigo("a", fait), frigo("b")]);
    expect(h.match(/data-round-fait/g)).toHaveLength(1);
    expect(h).toContain("Refaire un relevé Frigo a");
    expect(h).toContain('name="t:a"');
  });

  it("un dernier relevé hors plage ou un relevé manquant laisse la carte ouverte", () => {
    expect(html([frigo("a", { ...fait, lastConform: false })])).not.toContain("data-round-fait");
    expect(html([frigo("a", { ...fait, todayCount: 1 })])).not.toContain("data-round-fait");
  });

  it("un frigo suivi par une sonde connectée garde sa mesure à l'écran", () => {
    const sensor = { name: "S", temperature: "3 °C", at: "10:00", silent: false, conform: true };
    expect(html([frigo("a", { ...fait, sensor })])).not.toContain("data-round-fait");
  });

  it("la touche « Suivant » passe au champ suivant au lieu d'envoyer la tournée", () => {
    expect(readFileSync("src/components/haccp/temperature-input.tsx", "utf8")).toContain("onKeyDown={champSuivant}");
    expect(lirePage("src/app/(app)/haccp/round-form.tsx")).toContain("data-temp-suite");
  });
});
