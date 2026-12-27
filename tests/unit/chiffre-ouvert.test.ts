import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { suivreChiffre } from "@/lib/web/chiffre-ouvert";

/** C11-153 : la carte de droite descend sous sa voisine en s'ouvrant ; la page la suit. */
describe("« D'où vient ce chiffre ? » reste sous le doigt", () => {
  const scrollBy = vi.fn();
  let haut = 0;
  class Mot {
    constructor(private carte: boolean) {}
    closest(selecteur: string) {
      return this.carte && selecteur === "[data-figure] summary" ? this : null;
    }
    getBoundingClientRect() {
      return { top: haut };
    }
  }
  beforeEach(() => {
    vi.stubGlobal("Element", Mot);
    vi.stubGlobal("window", { scrollBy });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    scrollBy.mockClear();
  });
  const ouvre = (carte: boolean, avant: number, apres: number) => {
    haut = avant;
    suivreChiffre({ target: new Mot(carte) as unknown as EventTarget }, (f) => {
      haut = apres;
      f();
    });
  };

  it("défile d'autant que la carte a bougé, dans les deux sens", () => {
    ouvre(true, 568, 773);
    ouvre(true, 328, 270);
    expect(scrollBy.mock.calls.map(([o]) => o.top)).toEqual([205, -58]);
  });
  it("ne bouge ni une carte restée en place, ni un autre volet", () => {
    ouvre(true, 568, 568);
    ouvre(false, 100, 400);
    expect(scrollBy).not.toHaveBeenCalled();
  });
});
