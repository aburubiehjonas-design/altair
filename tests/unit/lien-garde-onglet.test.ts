import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Appli Planning, tour 40 : la page « Bienvenue » rechargée par le téléphone perdait le lien d'invitation. */
const store = new Map<string, string>();
const open = async (hash: string) => {
  vi.resetModules(); // page rechargée : plus rien en mémoire, l'onglet garde son stockage
  vi.stubGlobal("window", { location: { hash, search: "", pathname: "/bienvenue" } });
  return import("@/lib/react/use-url-token");
};

describe("lien d'invitation gardé dans l'onglet", () => {
  beforeEach(() => {
    store.clear();
    vi.useFakeTimers({ now: new Date("2026-12-25T09:00:00Z") });
    vi.stubGlobal("sessionStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  it("revient après un rechargement, puis s'oublie au bout de 30 minutes", async () => {
    expect((await open("#jeton=abc")).readUrlToken(false, true)).toBe("abc");
    const m = await open("");
    expect(m.readUrlToken(false, true)).toBe("abc");
    vi.advanceTimersByTime(m.TAB_TOKEN_MS);
    expect((await open("")).readUrlToken(false, true)).toBeNull();
    expect(store.size).toBe(0);
  });
  it("un nouveau lien remplace l'ancien ; les autres pages ne gardent rien", async () => {
    await open("#jeton=abc").then((m) => m.readUrlToken(false, true));
    expect((await open("#jeton=def")).readUrlToken(false, true)).toBe("def");
    expect((await open("")).readUrlToken(false, true)).toBe("def");
    store.clear();
    expect((await open("#jeton=ghi")).readUrlToken(false, false)).toBe("ghi");
    expect(store.size).toBe(0);
    expect((await open("")).readUrlToken(false, false)).toBeNull();
  });
  it("sans stockage, comme avant", async () => {
    vi.stubGlobal("sessionStorage", undefined);
    expect((await open("#jeton=abc")).readUrlToken(false, true)).toBe("abc");
    expect((await open("")).readUrlToken(false, true)).toBeNull();
  });
});
