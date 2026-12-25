import { afterEach, describe, expect, it, vi } from "vitest";
import { CLE_SAISIE, oublierOnglet } from "@/lib/web/cle-saisie";
import { cleBrouillon } from "@/lib/xiaohongshu/brouillon";

/** Audit 360°, chantier 13, tour 53 (C13-142) : compte quitté exprès, rien de commencé n'attend la personne suivante. */
describe("compte quitté exprès", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("efface la saisie et la publication commencées, garde le reste de l'onglet", () => {
    const onglet: Record<string, unknown> = {
      [CLE_SAISIE]: "{}",
      [cleBrouillon("e1", null)]: "{}",
      [cleBrouillon("e1", "p1")]: "{}",
      "altair:lien:/mot-de-passe": "{}",
    };
    Object.defineProperty(onglet, "removeItem", { value: (k: string) => delete onglet[k] });
    vi.stubGlobal("sessionStorage", onglet);
    oublierOnglet();
    expect(Object.keys(onglet)).toEqual(["altair:lien:/mot-de-passe"]);
  });
  it("ne casse rien quand le navigateur refuse le stockage", () => {
    vi.stubGlobal("sessionStorage", undefined);
    expect(() => oublierOnglet()).not.toThrow();
  });
});
