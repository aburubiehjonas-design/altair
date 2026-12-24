import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { remettreChoixSuivis } from "@/lib/web/choix-suivis";

const el = (tagName: string, dom: object, react?: object) =>
  ({ tagName, ...dom, ...(react ? { __reactProps$abc: react } : {}) }) as unknown as Element & {
    value: string;
    checked: boolean;
  };

describe("Listes et cases suivies par React après une remise à zéro (audit 360° C07-019)", () => {
  it("reprennent le choix affiché par React", () => {
    const liste = el("SELECT", { value: "1979" }, { value: "1501" });
    const caseCochee = el("INPUT", { type: "checkbox", checked: false }, { checked: true });
    remettreChoixSuivis([liste, caseCochee]);
    expect(liste.value).toBe("1501");
    expect(caseCochee.checked).toBe(true);
  });

  it("laissent les champs libres revenir à leur valeur de départ", () => {
    const libre = el("SELECT", { value: "a" }, { defaultValue: "b" });
    const horsReact = el("SELECT", { value: "a" });
    const texte = el("INPUT", { type: "text", value: "a" }, { value: "b" });
    const caseLibre = el("INPUT", { type: "checkbox", checked: false }, { defaultChecked: true });
    remettreChoixSuivis([libre, horsReact, texte, caseLibre]);
    expect([libre.value, horsReact.value, texte.value, caseLibre.checked]).toEqual(["a", "a", "a", false]);
  });

  it("la version de React de Next range toujours ses propriétés au même endroit", () => {
    const react = readFileSync("node_modules/next/dist/compiled/react-dom/cjs/react-dom-client.production.js", "utf8");
    expect(react).toContain('"__reactProps$"');
  });
});
