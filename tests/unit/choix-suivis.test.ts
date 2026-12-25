import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { remettreChoixSuivis, suivreDeparts } from "@/lib/web/choix-suivis";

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

describe("Même page, autre adresse : les champs suivent (audit 360°, C11-085)", () => {
  const page = { activeElement: null as unknown };
  beforeEach(() => vi.stubGlobal("document", page));
  afterEach(() => {
    page.activeElement = null;
    vi.unstubAllGlobals();
  });
  /** React change les propriétés de départ sans toucher au champ. */
  const adresse = (e: Element, react: object) => Object.assign(e, { __reactProps$abc: react });

  it("liste, case et texte reprennent la nouvelle valeur de départ", () => {
    const liste = el("SELECT", { type: "select-one", value: "cafe" }, { defaultValue: "cafe" });
    const coche = el("INPUT", { type: "checkbox", checked: true }, { defaultChecked: true });
    const texte = el("INPUT", { type: "text", value: "modifié" }, { defaultValue: "Lou" });
    const s = suivreDeparts();
    s.noter([liste, coche, texte]);
    adresse(liste, { defaultValue: "bistrot" });
    adresse(coche, { defaultChecked: undefined });
    adresse(texte, { defaultValue: "Alex" });
    s.remettre([liste, coche, texte]);
    expect([liste.value, coche.checked, texte.value]).toEqual(["bistrot", false, "Alex"]);
  });

  it("une liste sans valeur de départ revient à son premier choix, jamais à rien", () => {
    const motif = el("SELECT", { type: "select-one", value: "casse" }, { defaultValue: "casse" });
    // Le navigateur ne choisit rien quand la valeur demandée n'existe pas.
    Object.defineProperty(motif, "value", { set: () => Object.assign(motif, { selectedIndex: -1 }), get: () => "" });
    const s = suivreDeparts();
    s.noter([motif]);
    adresse(motif, {});
    s.remettre([motif]);
    expect(motif).toMatchObject({ selectedIndex: 0 });
  });

  it("un champ commencé dont le départ n'a pas changé garde sa saisie", () => {
    const note = el("TEXTAREA", { type: "textarea", value: "Brouillon" }, {});
    const liste = el("SELECT", { type: "select-one", value: "b" }, { defaultValue: "a" });
    const s = suivreDeparts();
    s.noter([note, liste]);
    s.remettre([note, liste]);
    expect([note.value, liste.value]).toEqual(["Brouillon", "b"]);
  });

  it("ne touche ni au champ en cours de frappe, ni aux champs suivis, cachés ou nouveaux", () => {
    const frappe = el("INPUT", { type: "search", value: "tom" }, { defaultValue: "" });
    const suivi = el("INPUT", { type: "text", value: "x" }, { value: "x" });
    const cache = el("INPUT", { type: "hidden", value: "x" }, { defaultValue: "x" });
    const s = suivreDeparts();
    s.noter([frappe, suivi, cache]);
    page.activeElement = frappe;
    adresse(frappe, { defaultValue: "to" });
    adresse(suivi, { value: "y" });
    adresse(cache, { defaultValue: "y" });
    const nouveau = el("SELECT", { type: "select-one", value: "z" }, { defaultValue: "a" });
    s.remettre([frappe, suivi, cache, nouveau]);
    expect([frappe.value, suivi.value, cache.value, nouveau.value]).toEqual(["tom", "x", "x", "z"]);
  });
});
