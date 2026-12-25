import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ecartHorloge, lireEcart, mesurerEcart } from "@/lib/haccp/heure-serveur";

const T = Date.parse("2026-12-24T10:00:00Z");
const entete = new Date(T).toUTCString();
const MIN = 60_000;

describe("appli HACCP, tour 25 : chronomètres sur une tablette mal réglée", () => {
  it("mesure l'avance ou le retard de l'appareil, et ignore moins de deux minutes", () => {
    expect(ecartHorloge(entete, T + 40 * MIN, T + 40 * MIN + 200)).toBe(-40 * MIN - 100);
    expect(ecartHorloge(entete, T - 30 * MIN, T - 30 * MIN)).toBe(30 * MIN);
    expect(ecartHorloge(entete, T + 90_000, T + 90_400)).toBe(0);
  });
  it("sans heure lisible, ou si l'horloge a reculé pendant la mesure : rien n'est corrigé", () => {
    expect(ecartHorloge(null, T, T)).toBeNull();
    expect(ecartHorloge("hier", T, T)).toBeNull();
    expect(ecartHorloge(entete, T, T - 1)).toBeNull();
  });
  it("dernier écart relu sans réseau, 12 heures au plus", () => {
    expect(lireEcart(`-2400000|${T}`, T + 60 * MIN)).toBe(-2_400_000);
    expect(lireEcart(`-2400000|${T}`, T + 13 * 60 * MIN)).toBe(0);
    for (const x of [null, "", "abc", "12"]) expect(lireEcart(x, T)).toBe(0);
  });
  it.each(["refroidissement/cooling-forms", "temperatures-produit/product-temp-forms"])("%s suit le serveur", (f) => {
    const s = readFileSync(`src/app/(app)/haccp/${f}.tsx`, "utf8");
    expect(s).toContain("useHeureServeur(");
    expect(s).not.toContain("Date.now()");
  });
});

describe("tour 65 : une seule demande d'heure pour tous les chronomètres de la page", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("douze chronomètres ensemble : un appel ; le réveil suivant en refait un", async () => {
    const appel = vi.fn(async () => new Response("{}", { headers: { date: new Date().toUTCString() } }));
    vi.stubGlobal("fetch", appel);
    expect(await Promise.all(Array.from({ length: 12 }, mesurerEcart))).toEqual(Array(12).fill(0));
    expect(appel).toHaveBeenCalledTimes(1);
    await mesurerEcart();
    expect(appel).toHaveBeenCalledTimes(2);
  });
  it("sans réseau : rien n'est corrigé, et la demande suivante repart", async () => {
    const appel = vi.fn(() => {
      throw new TypeError("Failed to fetch");
    });
    vi.stubGlobal("fetch", appel);
    expect(await mesurerEcart()).toBeNull();
    expect(await mesurerEcart()).toBeNull();
    expect(appel).toHaveBeenCalledTimes(2);
  });
});
