/** Listes qui s'appliquent dès qu'on les change (audit 360°, chantier 08, tour 37) : la flèche ouvre, Entrée choisit. */
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { changeSansOuvrir, listeAuClavier } from "@/lib/web/liste-au-clavier";

const touche = (key: string, plus: Partial<Record<"ctrlKey" | "metaKey" | "altKey", boolean>> = {}) => ({
  key,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  ...plus,
});
const appuyer = (key: string, showPicker?: () => void) => {
  const preventDefault = vi.fn();
  listeAuClavier({ ...touche(key), currentTarget: { showPicker } as unknown as HTMLSelectElement, preventDefault });
  return preventDefault;
};

describe("liste au clavier", () => {
  it("reconnaît les touches qui changent une liste fermée", () => {
    for (const k of ["ArrowDown", "ArrowUp", "Home", "End", "b"]) expect(changeSansOuvrir(touche(k)), k).toBe(true);
    for (const k of ["Tab", "Enter", " ", "Escape", "Shift"]) expect(changeSansOuvrir(touche(k)), k).toBe(false);
    expect(changeSansOuvrir(touche("r", { ctrlKey: true }))).toBe(false);
    expect(changeSansOuvrir(touche("ArrowDown", { altKey: true }))).toBe(false);
  });

  it("ouvre la liste au lieu de changer de restaurant", () => {
    const ouvre = vi.fn();
    expect(appuyer("ArrowDown", ouvre)).toHaveBeenCalledOnce();
    expect(ouvre).toHaveBeenCalledOnce();
    expect(appuyer("Tab", ouvre)).not.toHaveBeenCalled();
  });

  it("laisse la touche agir quand le navigateur ne sait pas ouvrir la liste", () => {
    expect(appuyer("ArrowDown")).not.toHaveBeenCalled();
    const refuse = () => {
      throw new Error("NotAllowedError");
    };
    expect(appuyer("ArrowDown", refuse)).not.toHaveBeenCalled();
  });

  it("est posée sur les trois listes de restaurant", () => {
    for (const f of ["shell/restaurant-switcher", "shell/org-switcher-select", "ui/establishment-select"])
      expect(readFileSync(`src/components/${f}.tsx`, "utf8"), f).toContain("onKeyDown={listeAuClavier}");
  });
});
