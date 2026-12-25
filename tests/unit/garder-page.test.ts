import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CACHE_HORS_LIGNE, fichiersDe, garderPage } from "@/lib/pwa/garder-page";

const page =
  '<script src="/_next/static/chunks/a.js"></script>"static/chunks/b.js" <link href="/_next/static/css/c.css">';

function appareil(res: Response, onLine = true) {
  const kept = new Map<string, Response | string>();
  const cache = {
    put: async (k: string, r: Response) => void kept.set(k, r),
    match: async (k: string) => kept.get(k),
    add: async (k: string) => void kept.set(k, "fichier"),
  };
  const open = vi.fn(async () => cache);
  vi.stubGlobal("window", { caches: {} });
  vi.stubGlobal("caches", { open });
  vi.stubGlobal("navigator", { onLine, serviceWorker: { ready: Promise.resolve({}) } });
  vi.stubGlobal("fetch", async () => res);
  return { kept, open };
}
afterEach(() => vi.unstubAllGlobals());

describe("page gardée pour l'ouvrir sans réseau (tour 83)", () => {
  it("écrit dans le cache que lit le service worker", () => {
    expect(readFileSync("public/sw.js", "utf8")).toContain(`const MY_CACHE = "${CACHE_HORS_LIGNE}"`);
  });
  it("appli Commande : ne prépare que des écrans que le service worker sait rouvrir", () => {
    const pages = /const PAGES = (\[.*\]);/.exec(readFileSync("src/components/purchasing/keep-pages.tsx", "utf8"))![1]!;
    const known = /const MODULE_PAGES = new Set\((\[.*\])\)/.exec(readFileSync("public/sw.js", "utf8"))![1]!;
    expect(JSON.parse(known)).toEqual(expect.arrayContaining(JSON.parse(pages)));
  });
  it("garde la page et ses fichiers, sans l'en-tête Vary qui empêcherait de la retrouver", async () => {
    const { kept, open } = appareil(new Response(page, { headers: { vary: "RSC" } }));
    expect(await garderPage("/stocks/inventaires/x")).toBe(true);
    expect(open).toHaveBeenCalledWith(CACHE_HORS_LIGNE);
    expect([...kept.keys()]).toEqual(["/stocks/inventaires/x", ...fichiersDe(page)]);
    expect(fichiersDe(page)).toEqual([
      "/_next/static/chunks/a.js",
      "/_next/static/chunks/b.js",
      "/_next/static/css/c.css",
    ]);
    expect((kept.get("/stocks/inventaires/x") as Response).headers.get("vary")).toBeNull();
  });
  it("ne garde ni une page de connexion, ni une erreur, ni rien sans réseau", async () => {
    const redirected = new Response(page);
    Object.defineProperty(redirected, "redirected", { value: true });
    for (const [res, onLine] of [
      [redirected, true],
      [new Response(page, { status: 500 }), true],
      [new Response(page), false],
    ] as const) {
      const { kept } = appareil(res, onLine);
      expect(await garderPage("/stocks/inventaires/x")).toBe(false);
      expect(kept.size).toBe(0);
    }
  });
});
