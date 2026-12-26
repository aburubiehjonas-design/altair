import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { remettreSaisie } from "@/lib/web/saisie-gardee";

/** Champ de texte réduit à ce que lit `saisie-gardee` (la suite tourne sans navigateur). */
class Champ {
  type = "text";
  lu = "";
  constructor(public name: string) {}
  get value() {
    return this.lu;
  }
  set value(v: string) {
    this.lu = v;
  }
  matches = () => false;
  dispatchEvent = () => true;
}

// Appli Commande, tour 127 : « abc » retrouvé dans un budget, corrigé aussitôt en « 0 », revenait 0,3 s plus tard.
describe("saisie retrouvée puis corrigée aussitôt", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("HTMLInputElement", Champ);
    for (const n of ["HTMLTextAreaElement", "HTMLSelectElement"]) vi.stubGlobal(n, class {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("garde la correction de la personne et remet seulement les autres champs", () => {
    const budget = new Champ("budget");
    const note = new Champ("note");
    let frappe: ((e: unknown) => void) | null = null;
    const form = {
      isConnected: true,
      elements: [budget, note],
      dataset: {},
      querySelectorAll: () => [],
      querySelector: () => null,
      addEventListener: (n: string, f: (e: unknown) => void) => n === "input" && (frappe = f),
      removeEventListener: (n: string) => n === "input" && (frappe = null),
    } as unknown as HTMLFormElement;
    const champ = (name: string, value: string) => ({ name, type: "text", value });
    remettreSaisie(form, { ids: "", champs: [champ("budget", "abc"), champ("note", "midi")] } as never);
    expect([budget.value, note.value]).toEqual(["abc", "midi"]);
    budget.value = "0";
    frappe!({ isTrusted: true, target: budget });
    note.value = ""; // vidé par la page, pas par la personne
    vi.runAllTimers();
    expect([budget.value, note.value]).toEqual(["0", "midi"]);
    expect(frappe).toBeNull();
  });
});
