import { describe, expect, it } from "vitest";
import { STORE_APPS, STORE_COMMON_PATHS, storeAppAllows, storeAppFromUserAgent, storeAppRedirect } from "@/lib/pwa/store-apps";
import { rememberedEstablishment } from "@/lib/web/establishment-choice";
import { isCentralPurchasingPath } from "@/lib/purchasing/central";

const app = (code: string) => STORE_APPS.find((a) => a.code === code)!;

describe("Applications des stores (v0.333)", () => {
  it("cinq applications aux noms demandés, identifiants distincts et définitifs", () => {
    expect(STORE_APPS.map((a) => a.storeName)).toEqual(["ALTAIR - HACCP", "ALTAIR - PLANNING", "ALTAIR - MARKETING", "ALTAIR - POINTEUSE", "ALTAIR - COMMANDE"]);
    expect(new Set(STORE_APPS.map((a) => a.bundleId)).size).toBe(5);
    for (const a of STORE_APPS) {
      expect(a.bundleId).toMatch(/^fr\.ajm\.altair\.[a-z]+$/);
      expect(a.shortName.length).toBeLessThanOrEqual(12);
      expect(a.camera.length).toBeGreaterThan(20);
      // Page de départ dans le module, ouverte aux restaurants (jamais la centrale d'achat).
      expect(storeAppAllows(a, a.startUrl)).toBe(true);
      expect(isCentralPurchasingPath(a.startUrl)).toBe(false);
      expect(STORE_COMMON_PATHS.includes(a.startUrl)).toBe(false);
    }
  });

  it("reconnaît l'application par son user-agent", () => {
    expect(storeAppFromUserAgent("Mozilla/5.0 (iPhone) AppleWebKit Mobile/15E148 AltairApp/haccp")?.code).toBe("haccp");
    expect(storeAppFromUserAgent("Mozilla/5.0 (Linux; Android 15) Chrome/131 Mobile Safari/537.36 AltairApp/commande")?.code).toBe("commande");
    expect(storeAppFromUserAgent("Mozilla/5.0 Chrome/131")).toBeNull();
    expect(storeAppFromUserAgent("AltairApp/inconnue")).toBeNull();
    expect(storeAppFromUserAgent(null)).toBeNull();
  });

  it("chaque application reste dans son module : les modules ne se mélangent pas", () => {
    const haccp = app("haccp"), commande = app("commande"), planning = app("planning"), pointeuse = app("pointeuse");
    expect(storeAppRedirect(haccp, "/haccp/releves")).toBeNull();
    expect(storeAppRedirect(haccp, "/planning")).toBe("/hors-application");
    expect(storeAppRedirect(haccp, "/")).toBe("/haccp");
    expect(storeAppRedirect(commande, "/achats/catalogue")).toBeNull();
    expect(storeAppRedirect(commande, "/haccp")).toBe("/hors-application");
    expect(storeAppRedirect(planning, "/pointeuse")).toBe("/hors-application");
    expect(storeAppRedirect(planning, "/mon-planning/documents")).toBeNull();
    expect(storeAppRedirect(pointeuse, "/planning")).toBe("/hors-application");
    // Fichiers (logo, icônes) toujours servis.
    expect(storeAppRedirect(haccp, "/brand/altair-logo.svg")).toBeNull();
    expect(storeAppRedirect(haccp, "/_next/static/chunks/app.js")).toBeNull();
    // « /haccpx » n'est pas « /haccp ».
    expect(storeAppAllows(haccp, "/haccpx")).toBe(false);
  });

  it("connexion, compte et page d'explication restent ouverts partout (pas de boucle)", () => {
    for (const a of STORE_APPS) {
      for (const p of ["/login", "/login?suite=/haccp", "/profil", "/hors-application", "/acces-refuse", "/tablette", "/confidentialite"]) expect(storeAppRedirect(a, p), `${a.code} ${p}`).toBeNull();
    }
  });

  it("établissement retenu : seulement parmi ceux accessibles", () => {
    expect(rememberedEstablishment("a", ["a", "b"])).toBe("a");
    expect(rememberedEstablishment("z", ["a", "b"])).toBeNull();
    expect(rememberedEstablishment("all", ["a", "b"])).toBe("all");
    expect(rememberedEstablishment("all", ["a"])).toBeNull();
    expect(rememberedEstablishment(undefined, ["a"])).toBeNull();
  });
});
