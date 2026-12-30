import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CLE_COPIES, copiesDuCompte } from "@/lib/pwa/copies-du-compte";
import { CACHE_HORS_LIGNE } from "@/lib/pwa/garder-page";

/** Appli Planning, tour 257 : sur un téléphone partagé, le planning gardé de l'un ne s'ouvre jamais chez l'autre. */
let m: Map<string, string>;
let efface: string[];
beforeEach(() => {
  m = new Map();
  efface = [];
  vi.stubGlobal("window", { caches: {} });
  vi.stubGlobal("caches", { delete: async (k: string) => efface.push(k) > 0 });
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  });
});
afterEach(() => vi.unstubAllGlobals());

it("première ouverture, puis même compte : la copie reste", async () => {
  expect(await copiesDuCompte("lou:a")).toBe(false);
  expect(await copiesDuCompte("lou:a")).toBe(false);
  expect(efface).toEqual([]);
});

it("un collègue ouvre son invitation, ou la personne change de société : la copie s'efface", async () => {
  await copiesDuCompte("lou:a");
  expect(await copiesDuCompte("ines:a")).toBe(true);
  expect(await copiesDuCompte("ines:a")).toBe(false);
  expect(await copiesDuCompte("ines:b")).toBe(true);
  expect(efface).toEqual([CACHE_HORS_LIGNE, CACHE_HORS_LIGNE]);
  expect(m.get(CLE_COPIES)).toBe("ines:b");
});

it("assistance ALTAIR : rien ne reste sur l'ordinateur de l'équipe", async () => {
  await copiesDuCompte("lou:a");
  expect(await copiesDuCompte(null)).toBe(true);
  expect(await copiesDuCompte(null)).toBe(true);
  expect(m.get(CLE_COPIES)).toBe("lou:a");
});

it("navigateur sans mémoire hors ligne : aucun effet", async () => {
  vi.stubGlobal("window", {});
  expect(await copiesDuCompte("lou:a")).toBe(false);
});
