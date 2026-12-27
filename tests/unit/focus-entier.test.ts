import { afterEach, describe, expect, it, vi } from "vitest";
import { decalage, ecouterFocus, montrerEntier } from "@/lib/web/focus-entier";

/** C11-156 : à la touche Tab, l'élément choisi se voit en entier dans une rangée ou un tableau qui défile de côté. */
describe("élément choisi au clavier", () => {
  const libre = { left: 100, right: 600 };
  it("défile du nécessaire, à droite comme à gauche", () => {
    expect(decalage({ left: 593, right: 640 }, libre)).toBe(40);
    expect(decalage({ left: 80, right: 130 }, libre)).toBe(-20);
    expect(decalage({ left: 100, right: 600 }, libre)).toBe(0);
  });
  it("trop large pour la place : son début d'abord", () => {
    expect(decalage({ left: 200, right: 900 }, libre)).toBe(100);
  });

  describe("dans un tableau", () => {
    class Noeud {
      parentElement: Noeud | null = null;
      children: Noeud[] = [];
      scrollWidth = 0;
      clientWidth = 0;
      scrollBy = vi.fn();
      constructor(
        public nom: string,
        public x: [number, number],
        public style: Record<string, string> = {},
        ...enfants: Noeud[]
      ) {
        this.children = enfants;
        for (const e of enfants) e.parentElement = this;
      }
      contains(n: Noeud | null): boolean {
        return n === this || this.children.some((e) => e.contains(n));
      }
      closest(s: string): Noeud | null {
        return s.split(", ").includes(this.nom) ? this : (this.parentElement?.closest(s) ?? null);
      }
      getBoundingClientRect() {
        return { left: this.x[0], right: this.x[1] };
      }
    }
    afterEach(() => vi.unstubAllGlobals());
    const page = (jour: [number, number]) => {
      const lien = new Noeud("a", jour);
      const total = new Noeud("a", [560, 600]);
      const zone = new Noeud(
        "div",
        [0, 600],
        { overflowX: "auto" },
        new Noeud(
          "tr",
          [0, 900],
          {},
          new Noeud("th", [0, 100], { position: "sticky", left: "0px" }),
          new Noeud("td", jour, {}, lien),
          new Noeud("td", [550, 600], { position: "sticky", left: "auto" }, total),
        ),
      );
      zone.scrollWidth = 900;
      zone.clientWidth = 600;
      vi.stubGlobal("HTMLElement", Noeud);
      vi.stubGlobal("document", {});
      vi.stubGlobal("getComputedStyle", (n: Noeud) => ({ position: "static", overflowX: "visible", ...n.style }));
      return { zone, lien, total };
    };
    const choisir = (n: Noeud) => montrerEntier(n as unknown as EventTarget);

    it("un jour caché par la colonne « Total » ou par le nom revient dans la partie libre", () => {
      const a = page([560, 590]);
      choisir(a.lien);
      expect(a.zone.scrollBy).toHaveBeenCalledWith({ left: 40, behavior: "instant" });
      const b = page([60, 90]);
      choisir(b.lien);
      expect(b.zone.scrollBy).toHaveBeenCalledWith({ left: -40, behavior: "instant" });
    });
    it("rien ne bouge pour un élément visible ou placé dans une colonne figée", () => {
      const a = page([300, 330]);
      choisir(a.lien);
      choisir(a.total);
      expect(a.zone.scrollBy).not.toHaveBeenCalled();
    });
    it("seulement après la touche Tab : un champ choisi à la souris ne fait rien bouger", () => {
      const { zone, lien } = page([560, 590]);
      const veilles: Record<string, (e: unknown) => void> = {};
      vi.stubGlobal("document", {
        addEventListener: (n: string, f: (e: unknown) => void) => (veilles[n] = f),
        removeEventListener: vi.fn(),
      });
      vi.stubGlobal("requestAnimationFrame", (f: () => void) => f());
      ecouterFocus();
      veilles.keydown!({ key: "Tab" });
      veilles.pointerdown!({});
      veilles.focusin!({ target: lien });
      expect(zone.scrollBy).not.toHaveBeenCalled();
      veilles.keydown!({ key: "Tab" });
      veilles.focusin!({ target: lien });
      expect(zone.scrollBy).toHaveBeenCalledOnce();
    });
  });
});
