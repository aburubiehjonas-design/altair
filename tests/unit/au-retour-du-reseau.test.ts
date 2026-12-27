import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { auRetourDuReseau } from "@/lib/web/au-retour-du-reseau";
import { rechargerSiNouvelleVersion } from "@/lib/web/nouvelle-version";
import { SAISIE_A_GARDER } from "@/lib/web/saisie-signaux";

const perdu = () => new Error("Failed to load chunk /_next/static/chunks/abc.js");

/** Réseau coupé dans la seconde qui suit l'ouverture d'une page (C14-205). */
describe("partie de la mise en page chargée après l'écran", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  beforeEach(() => vi.stubGlobal("window", new EventTarget()));

  it("attend le retour du réseau au lieu d'échouer", async () => {
    let reseau = false;
    vi.stubGlobal("fetch", async () => {
      if (!reseau) throw new TypeError("Failed to fetch");
      return new Response("{}");
    });
    const charger = vi.fn(async () => {
      if (!reseau) throw perdu();
      return "chargé";
    });
    const fin = auRetourDuReseau(charger, 60_000);
    await vi.waitFor(() => expect(charger).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 20));
    reseau = true;
    window.dispatchEvent(new Event("online"));
    await expect(fin).resolves.toBe("chargé");
    expect(charger).toHaveBeenCalledTimes(2);
  });

  it("laisse passer l'erreur quand ALTAIR répond : le morceau a disparu avec une nouvelle version", async () => {
    vi.stubGlobal("fetch", async () => new Response("{}"));
    await expect(
      auRetourDuReseau(async () => {
        throw perdu();
      }),
    ).rejects.toThrow(/Failed to load chunk/);
  });

  it("ne recharge jamais la page sans réseau", () => {
    const garde = vi.fn();
    window.addEventListener(SAISIE_A_GARDER, garde);
    vi.stubGlobal("navigator", { onLine: false });
    expect(rechargerSiNouvelleVersion(perdu())).toBe(false);
    expect(garde).not.toHaveBeenCalled();
  });

  it("couvre chaque partie chargée à part", () => {
    for (const f of ["plus-tard", "store-app-only", "org-switcher"]) {
      const code = readFileSync(`src/components/shell/${f}.tsx`, "utf8");
      expect(code.match(/dynamic\(/g)?.length, f).toBe(code.match(/auRetourDuReseau\(\(\)/g)?.length);
    }
  });
});
