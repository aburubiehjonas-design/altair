import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { STORES, anyStoreLive, storesSentence, type StoreListing } from "@/lib/site/stores";

// Site public : applications sur l'App Store et Google Play (demande du porteur, 14/12/2026).
describe("site public : boutiques d'applications", () => {
  it("place l'App Store en premier (règle Apple) et couvre les deux boutiques", () => {
    expect(STORES.map((s) => s.id)).toEqual(["app-store", "google-play"]);
  });

  it("n'utilise un badge officiel qu'avec une adresse publiée, et le fichier existe", () => {
    for (const s of STORES) {
      if (s.badge) {
        expect(s.url, `${s.name} : badge officiel sans application publiée`).not.toBeNull();
        expect(existsSync(join("public", s.badge))).toBe(true);
      }
      if (s.url) expect(s.url).toMatch(/^https:\/\/(apps\.apple\.com|play\.google\.com)\//);
    }
  });

  it("dit « Bientôt » tant que rien n'est publié, puis « Disponibles »", () => {
    const soon: StoreListing[] = STORES.map((s) => ({ ...s, url: null, badge: null }));
    expect(anyStoreLive(soon)).toBe(false);
    expect(storesSentence(soon)).toBe("Bientôt sur l'App Store et Google Play");
    const half = soon.map((s) => (s.id === "google-play" ? { ...s, url: "https://play.google.com/store/apps/dev?id=1" } : s));
    expect(storesSentence(half)).toBe("Disponibles sur Google Play, bientôt sur l'App Store");
    const live = soon.map((s) => ({ ...s, url: "https://apps.apple.com/fr/developer/x" }));
    expect(anyStoreLive(live)).toBe(true);
    expect(storesSentence(live)).toBe("Disponibles sur l'App Store et Google Play");
  });
});
