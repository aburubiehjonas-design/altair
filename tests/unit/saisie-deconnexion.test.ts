import { afterEach, describe, expect, it, vi } from "vitest";
import { loginAfterLogout, loginUrlFor } from "@/lib/auth/return-path";
import { CLE_SAISIE, oublierSaisie } from "@/lib/web/cle-saisie";
import { DUREE_SAISIE_MS, saisieEnAttente } from "@/lib/web/saisie-gardee";

/** Audit 360°, chantier 13, tour 34 (C13-100) : une saisie coupée ne survit ni à une déconnexion, ni à son délai. */
describe("saisie coupée, puis compte quitté", () => {
  const onglet = new Map<string, string>();
  const poser = (at: number) => {
    onglet.set(CLE_SAISIE, JSON.stringify({ path: "/clients", owner: "u:o", at, ids: "", bouton: "", champs: [] }));
    vi.stubGlobal("sessionStorage", {
      getItem: (k: string) => onglet.get(k) ?? null,
      removeItem: (k: string) => onglet.delete(k),
    });
  };
  afterEach(() => vi.unstubAllGlobals());

  it("trop ancienne, elle quitte aussi l'onglet ; récente, elle attend", () => {
    poser(Date.now() - 1000);
    expect(saisieEnAttente()?.path).toBe("/clients");
    expect(onglet.size).toBe(1);
    poser(Date.now() - DUREE_SAISIE_MS - 1000);
    expect(saisieEnAttente()).toBeNull();
    expect(onglet.size).toBe(0);
  });
  it("s'efface sans erreur, même si le navigateur refuse le stockage", () => {
    poser(Date.now());
    oublierSaisie();
    expect(onglet.size).toBe(0);
    vi.stubGlobal("sessionStorage", undefined);
    expect(() => oublierSaisie()).not.toThrow();
  });
  it("la déconnexion voulue se distingue de la session expirée", () => {
    expect(loginUrlFor("/haccp")).toBe("/login?suite=%2Fhaccp");
    expect(loginAfterLogout("/haccp")).toBe("/login?suite=%2Fhaccp&quitte=1");
    expect(loginAfterLogout("/tablette")).toBe("/login?quitte=1");
  });
});
