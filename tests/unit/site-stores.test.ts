import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { STORE_APPS } from "@/lib/pwa/store-apps";
import { storeAppIcon } from "@/components/site/stores";
import { APPLE_APP_IDS, STORES, anyStoreLive, storeLive, storesSentence, type StoreListing } from "@/lib/site/stores";

// Site public : applications sur l'App Store et Google Play (demande du porteur, 14/12/2026).
describe("site public : boutiques d'applications", () => {
  it("place l'App Store en premier (règle Apple) et couvre les deux boutiques", () => {
    expect(STORES.map((s) => s.id)).toEqual(["app-store", "google-play"]);
  });

  it("Google Play publié (14/12/2026) : un lien officiel par application, d'après son identifiant", () => {
    const play = STORES.find((s) => s.id === "google-play")!;
    expect(storeLive(play)).toBe(true);
    for (const a of STORE_APPS)
      expect(play.appUrl!(a.bundleId)).toBe(`https://play.google.com/store/apps/details?id=${a.bundleId}&hl=fr`);
  });

  it("App Store publié (17/12/2026) : un lien apps.apple.com par application, chacune son identifiant Apple", () => {
    const apple = STORES.find((s) => s.id === "app-store")!;
    expect(storeLive(apple)).toBe(true);
    const urls = STORE_APPS.map((a) => apple.appUrl!(a.bundleId));
    for (const u of urls) expect(u).toMatch(/^https:\/\/apps\.apple\.com\/fr\/app\/id\d{10}$/);
    expect(new Set(urls).size).toBe(STORE_APPS.length);
    expect(Object.keys(APPLE_APP_IDS).sort()).toEqual(STORE_APPS.map((a) => a.bundleId).sort());
  });

  it("n'utilise un badge officiel que pour une boutique publiée, et le fichier existe", () => {
    for (const s of STORES) {
      if (s.badge) {
        expect(storeLive(s), `${s.name} : badge officiel sans application publiée`).toBe(true);
        expect(existsSync(join("public", s.badge))).toBe(true);
      }
      if (s.appUrl)
        expect(s.appUrl("fr.ajm.altair.haccp")).toMatch(/^https:\/\/(apps\.apple\.com|play\.google\.com)\//);
    }
  });

  it("dit « Bientôt » tant que rien n'est publié, puis « Disponibles »", () => {
    const url = () => "https://play.google.com/store/apps/details?id=x";
    const soon: StoreListing[] = STORES.map((s) => ({ ...s, appUrl: null, badge: null }));
    expect(anyStoreLive(soon)).toBe(false);
    expect(storesSentence(soon)).toBe("Bientôt sur l'App Store et Google Play");
    const half = soon.map((s) => (s.id === "google-play" ? { ...s, appUrl: url } : s));
    expect(storesSentence(half)).toBe("Disponibles sur Google Play, bientôt sur l'App Store");
    expect(storesSentence(soon.map((s) => ({ ...s, appUrl: url })))).toBe("Disponibles sur l'App Store et Google Play");
    expect(storesSentence()).toBe("Disponibles sur l'App Store et Google Play");
  });

  it("chaque application a son icône de boutique devant son nom (demande du porteur, 14/12/2026)", () => {
    for (const a of STORE_APPS) expect(existsSync(join("public", storeAppIcon(a.code))), a.code).toBe(true);
  });
});
