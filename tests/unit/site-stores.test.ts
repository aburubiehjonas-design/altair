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

// Aide › Applications (v0.634.9) : un seul QR code par application, qui ouvre la boutique du téléphone.
describe("lien /appli/<code> : boutique du téléphone", () => {
  it("iPhone et iPad → App Store, Android → Google Play, ordinateur → aucune", async () => {
    const { storeForUserAgent, storeUrlFor } = await import("@/lib/site/stores");
    const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148";
    const android = "Mozilla/5.0 (Linux; Android 15; SM-S921B) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36";
    const pc = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36";
    expect(storeForUserAgent(iphone)).toBe("app-store");
    expect(storeForUserAgent("Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)")).toBe("app-store");
    expect(storeForUserAgent(android)).toBe("google-play");
    expect(storeForUserAgent(pc)).toBeNull();
    expect(storeForUserAgent(null)).toBeNull();
    expect(storeUrlFor("fr.ajm.altair.haccp", iphone)).toBe("https://apps.apple.com/fr/app/id6846224861");
    expect(storeUrlFor("fr.ajm.altair.haccp", android)).toBe(
      "https://play.google.com/store/apps/details?id=fr.ajm.altair.haccp&hl=fr",
    );
    expect(storeUrlFor("fr.ajm.altair.haccp", pc)).toBeNull();
  });

  it("la route renvoie le téléphone vers sa boutique, l'ordinateur vers l'encart du site", async () => {
    const { GET } = await import("@/app/appli/[code]/route");
    const call = (code: string, ua: string) =>
      GET(new Request(`https://altair.paris/appli/${code}`, { headers: { "user-agent": ua } }), {
        params: Promise.resolve({ code }),
      });
    const a = await call("planning", "Mozilla/5.0 (Linux; Android 15)");
    expect(a.status).toBe(302);
    expect(a.headers.get("location")).toBe(
      "https://play.google.com/store/apps/details?id=fr.ajm.altair.planning&hl=fr",
    );
    expect((await call("planning", "Mozilla/5.0 (Windows NT 10.0)")).headers.get("location")).toBe(
      "/decouvrir#applications",
    );
    expect((await call("inconnue", "Mozilla/5.0 (iPhone)")).headers.get("location")).toBe("/decouvrir#applications");
  });
});
