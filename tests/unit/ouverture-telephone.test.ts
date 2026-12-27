import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apresImage } from "@/lib/web/apres-image";
import { markScrollRegions } from "@/lib/web/scroll-regions";

const lis = (f: string) => readFileSync(f, "utf8");
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** Audit 360°, chantier 10, tour 59 : écrire entre deux mesures refaisait la mise en page de tout l'écran à chaque tableau. */
describe("zones qui défilent", () => {
  const journal: string[] = [];
  function zone(
    nom: string,
    { large, lien = false, marquee = false }: { large: boolean; lien?: boolean; marquee?: boolean },
  ) {
    const attributs: Record<string, string> = marquee ? { tabindex: "0", role: "region", "aria-label": "Ancien" } : {};
    return {
      attributs,
      tagName: "DIV",
      dataset: marquee ? { scrollRegion: "" } : ({} as Record<string, string>),
      hasAttribute: (a: string) => a in attributs,
      getAttribute: (a: string) => attributs[a] ?? null,
      setAttribute: (a: string, v: string) => {
        journal.push(`écrit ${nom}`);
        attributs[a] = v;
      },
      removeAttribute: (a: string) => {
        journal.push(`écrit ${nom}`);
        delete attributs[a];
      },
      set tabIndex(v: number) {
        journal.push(`écrit ${nom}`);
        attributs.tabindex = String(v);
      },
      get scrollWidth() {
        journal.push(`mesure ${nom}`);
        return large ? 900 : 300;
      },
      clientWidth: 300,
      scrollHeight: 100,
      clientHeight: 100,
      querySelector: () => (lien ? {} : null),
      closest: () => null,
    };
  }
  beforeEach(() => {
    journal.length = 0;
    vi.stubGlobal("getComputedStyle", () => ({ overflowX: "auto", overflowY: "visible" }));
  });

  it("mesure tout avant d'écrire, et marque les bonnes zones", () => {
    const deborde = zone("a", { large: true });
    const tient = zone("b", { large: false });
    const avecLien = zone("c", { large: true, lien: true });
    const plusLarge = zone("d", { large: false, marquee: true });
    const autre = zone("e", { large: true });
    vi.stubGlobal("document", { querySelectorAll: () => [deborde, tient, avecLien, plusLarge, autre] });
    markScrollRegions();
    const premiereEcriture = journal.findIndex((x) => x.startsWith("écrit"));
    expect(premiereEcriture).toBeGreaterThan(0);
    expect(journal.slice(premiereEcriture).filter((x) => x.startsWith("mesure"))).toEqual([]);
    expect(deborde.attributs).toEqual({
      tabindex: "0",
      role: "region",
      "aria-label": "Tableau (défilement horizontal)",
    });
    expect(autre.attributs.tabindex).toBe("0");
    expect([tient.attributs, avecLien.attributs, plusLarge.attributs]).toEqual([{}, {}, {}]);
    // Rejouée sans changement : plus rien à écrire.
    journal.length = 0;
    markScrollRegions();
    expect(journal.filter((x) => x.startsWith("écrit"))).toEqual([]);
  });
});

describe("apresImage", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("window", { setTimeout, clearTimeout });
  });

  it("lance la suite une seule fois, après l'image", () => {
    let image = () => {};
    vi.stubGlobal("requestAnimationFrame", (f: () => void) => ((image = f), 1));
    vi.stubGlobal("cancelAnimationFrame", () => {});
    const suite = vi.fn();
    apresImage(suite);
    vi.advanceTimersByTime(100);
    expect(suite).not.toHaveBeenCalled();
    image();
    vi.advanceTimersByTime(3000);
    expect(suite).toHaveBeenCalledOnce();
  });

  it("n'attend pas une image qui ne vient pas (onglet en arrière-plan), et s'annule", () => {
    vi.stubGlobal("requestAnimationFrame", () => 1);
    vi.stubGlobal("cancelAnimationFrame", () => {});
    const suite = vi.fn();
    apresImage(suite);
    vi.advanceTimersByTime(1000);
    expect(suite).toHaveBeenCalledOnce();
    const annulee = vi.fn();
    apresImage(annulee)();
    vi.advanceTimersByTime(3000);
    expect(annulee).not.toHaveBeenCalled();
  });
});

describe("longues listes et accueil au téléphone", () => {
  it.each([
    "stocks/dates-limites/lot-table",
    "achats/avoirs/credit-table",
    "achats/commandes/order-history",
    "achats/controle/order-cards",
    "achats/receptions/reception-lists",
    "menus/allergenes/matrix-rows",
    "menus/recipe-lists",
    "rh/presence/month-rows",
  ])("%s : une ligne déjà écrite n'est pas redessinée quand la suite arrive", (f) => {
    const source = lis(`src/app/(app)/${f}.tsx`);
    expect(source).toContain("useStaged(");
    expect(source).toMatch(/= memo\(function /);
  });

  it("l'accueil garde toutes ses tâches, y compris les repliées", () => {
    const taches = lis("src/app/(app)/packs-a-faire.tsx");
    expect(taches).toContain("first.map((t) =>");
    expect(taches).toMatch(/<Ensuite>\s*<ul[^>]*>\s*\{rest\.map\(\(t\) =>/);
    expect(lis("src/app/(app)/packs-home.tsx")).toContain(
      "hautRempli ? <Ensuite telephone>{grille}</Ensuite> : grille",
    );
  });
});
