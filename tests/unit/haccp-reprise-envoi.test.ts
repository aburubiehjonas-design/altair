import { describe, expect, it } from "vitest";
import { attenteReprise, envoiRedirige, etatEnvoi } from "@/lib/haccp/offline-suite";

describe("appli HACCP, tour 26 : envoi coupé en route", () => {
  it("reprend vite, puis laisse la main à l'essai de chaque minute", () => {
    expect([0, 1, 2, 3, 4, 50].map(attenteReprise)).toEqual([5_000, 10_000, 20_000, 40_000, null, null]);
  });

  it("ne parle d'attendre le réseau que lorsqu'il manque vraiment", () => {
    expect(etatEnvoi(true, false)).toContain("retour du réseau");
    expect(etatEnvoi(false, true)).toContain("en cours");
    expect(etatEnvoi(false, false)).not.toContain("réseau");
  });

  it("s'arrête quand ALTAIR demande de se reconnecter, pas pour une simple coupure", () => {
    const vers = Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;push;/login;307;" });
    expect(envoiRedirige(vers)).toBe(true);
    expect(envoiRedirige(new TypeError("Failed to fetch"))).toBe(false);
    expect(envoiRedirige(null)).toBe(false);
  });
});
