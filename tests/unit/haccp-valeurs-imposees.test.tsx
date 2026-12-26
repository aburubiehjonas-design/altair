import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { lirePage } from "../lire-page";
import { MethodForm, type MethodRow } from "@/app/(app)/haccp/refroidissement/method-forms";

const method: MethodRow = {
  id: "m",
  name: "Cellule",
  method: "cellule",
  equipmentId: null,
  maxQuantityKg: null,
  container: null,
  targetTemp: "3.0",
  maxMinutes: 90,
  checkEveryMinutes: null,
  steps: null,
  archived: false,
};
const every = (initial?: MethodRow) =>
  renderToStaticMarkup(createElement(MethodForm, { establishmentId: "e", kinds: [], equipment: [], initial })).match(
    /<input[^>]*name="checkEveryMinutes"[^>]*>/,
  )![0];

describe("aucune valeur choisie à la place de l'équipe", () => {
  it("C01-193 : une méthode sans rappel s'ouvre sans rappel ; une nouvelle en propose un", () => {
    expect(every(method)).toContain('value=""');
    expect(every({ ...method, checkEveryMinutes: 45 })).toContain('value="45"');
    expect(every()).toContain('value="30"');
  });
  it("C01-192 : la réception n'envoie jamais « acceptée avec réserves » sans que la décision soit touchée", () => {
    const src = lirePage("src/app/(app)/haccp/receptions/reception-form.tsx");
    expect(src).toContain('r.decision || "accepte"');
    expect(src).not.toMatch(/decision \|\| "accepte_reserve"/);
  });
});
