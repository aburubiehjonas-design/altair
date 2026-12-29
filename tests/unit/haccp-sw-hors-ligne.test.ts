import { readFileSync } from "node:fs";
import vm from "node:vm";
import { beforeEach, describe, expect, it } from "vitest";
import { HACCP_OFFLINE_PAGES } from "@/lib/haccp/offline-pages";

/**
 * Appli HACCP sans réseau (chantier du 23/12, tour 1) : le vrai public/sw.js tourne ici avec un cache et un réseau simulés.
 */
const ORIGIN = "https://altair.test";
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const LIST = "33333333-3333-4333-8333-333333333333";
type Handler = (e: Record<string, unknown>) => void;

function worker() {
  const store = new Map<string, Response>();
  const abs = (k: unknown) => new URL(typeof k === "string" ? k : (k as { url: string }).url, ORIGIN).href;
  const stockage = { plein: false, refuse: false };
  const cache = {
    keys: async () => [...store.keys()].map((url) => ({ url })),
    match: async (k: unknown) => store.get(abs(k))?.clone(),
    put: async (k: unknown, r: Response) => {
      if (stockage.plein) throw new DOMException("Quota exceeded.", "QuotaExceededError");
      store.set(abs(k), r);
    },
    delete: async (k: unknown) => store.delete(abs(k)),
  };
  const net = { up: true, asked: [] as string[], page: (p: string) => `<h1>${p}</h1>` };
  const on: Record<string, Handler> = {};
  const self = {
    location: new URL(ORIGIN),
    skipWaiting: () => {},
    clients: { claim: async () => {} },
    addEventListener: (n: string, h: Handler) => void (on[n] = h),
  };
  const fetchFake = async (r: unknown) => {
    const url = abs(r);
    net.asked.push(new URL(url).pathname);
    if (!net.up) throw new TypeError("Failed to fetch");
    const res = new Response(net.page(new URL(url).pathname), { headers: { "content-type": "text/html" } });
    Object.defineProperty(res, "url", { value: url });
    return res;
  };
  vm.runInNewContext(readFileSync("public/sw.js", "utf8"), {
    self,
    caches: {
      open: async () => {
        if (stockage.refuse) throw new DOMException("Refusé.", "SecurityError");
        return cache;
      },
      keys: async () => [],
      delete: async () => {
        if (stockage.refuse) throw new DOMException("Refusé.", "SecurityError");
        store.clear();
      },
    },
    fetch: fetchFake,
    addEventListener: self.addEventListener,
    ...{ URL, Response, Headers, Request, AbortController, TypeError, Date, Set, Map, setTimeout, clearTimeout },
  });
  const wait: Promise<unknown>[] = [];
  const settle = async () => {
    while (wait.length) await wait.shift();
  };
  const open = async (path: string, mode = "navigate", referrer = "") => {
    let out: Promise<Response> | undefined;
    on.fetch!({
      request: { method: "GET", mode, url: ORIGIN + path, headers: new Headers(), referrer },
      respondWith: (r: Promise<Response>) => (out = r),
      waitUntil: (p: Promise<unknown>) => wait.push(p),
    });
    const text = out ? await (await out).text() : null;
    await settle();
    return text;
  };
  const prepare = async (e: string) => {
    on.message!({
      data: { type: "altair-haccp-preparer", paths: HACCP_OFFLINE_PAGES.map((p) => `${p}?e=${e}`) },
      waitUntil: (p: Promise<unknown>) => wait.push(p),
    });
    await settle();
  };
  return { net, open, prepare, stockage, store };
}

describe("service worker : écrans HACCP sans réseau", () => {
  let w: ReturnType<typeof worker>;
  beforeEach(() => {
    w = worker();
  });

  it("prépare d'avance tous les écrans qui gardent une saisie, listes de contrôle comprises", async () => {
    w.net.page = (p) =>
      p === "/haccp/checklists" ? `<a href="/haccp/checklists/${LIST}">Remplir</a>` : `<h1>${p}</h1>`;
    await w.prepare(A);
    w.net.up = false;
    for (const p of HACCP_OFFLINE_PAGES) expect(await w.open(`${p}?e=${A}`)).not.toContain("Pas de réseau");
    expect(await w.open(`/haccp/checklists/${LIST}`)).toBe(`<h1>/haccp/checklists/${LIST}</h1>`);
  });

  it("ne redemande pas au serveur une copie de moins de 20 minutes", async () => {
    await w.prepare(A);
    const n = w.net.asked.length;
    await w.prepare(A);
    expect(w.net.asked.length).toBe(n);
  });

  it("n'ouvre jamais la copie d'un autre établissement", async () => {
    await w.prepare(A);
    w.net.up = false;
    const t = await w.open(`/haccp/releves?e=${B}`);
    expect(t).toContain("Pas de réseau");
    // Et propose de revenir au restaurant déjà ouvert, au lieu de rester bloqué là (tour 30).
    expect(t).toContain("Revenir au dernier restaurant ouvert");
  });

  it.each(["plein", "refuse"] as const)("stockage %s : avec du réseau, tout s'ouvre quand même", async (cas) => {
    w.stockage[cas] = true;
    for (const p of ["/haccp", "/haccp/releves", "/haccp/nuisibles", "/achats/accueil", "/tablette", "/mon-planning"])
      expect(await w.open(p)).toBe(`<h1>${p}</h1>`);
    expect(await w.open("/mon-planning/pointer")).toBe("<h1>/mon-planning/pointer</h1>");
    const fichier = "/_next/static/chunks/a.js";
    expect(await w.open(fichier, "cors", `${ORIGIN}/haccp`)).toBe(`<h1>${fichier}</h1>`);
    await w.prepare(A);
    w.net.up = false;
    expect(await w.open("/haccp/releves")).toContain("Pas de réseau");
  });

  it("ne propose pas de retour quand rien n'est gardé", async () => {
    w.net.up = false;
    expect(await w.open(`/haccp/releves?e=${B}`)).not.toContain("Revenir au dernier restaurant");
  });

  it("une page non gardée propose les écrans utilisables, dans le même établissement", async () => {
    await w.prepare(A);
    w.net.up = false;
    const t = await w.open(`/haccp/receptions/nouvelle?e=${A}`);
    expect(t).toContain("data-haccp-secours");
    expect(t).toContain(`href="/haccp/releves?e=${A}"`);
  });

  it("« Qui êtes-vous ? » ne remplace jamais une bonne copie", async () => {
    await w.open(`/haccp/releves?e=${A}`);
    w.net.page = () => "<section data-haccp-gate>Qui êtes-vous ?</section>";
    await w.open(`/haccp/releves?e=${A}`);
    w.net.up = false;
    expect(await w.open(`/haccp/releves?e=${A}`)).toBe("<h1>/haccp/releves</h1>");
  });

  it("le ménage garde les fichiers dont une page gardée a besoin", async () => {
    w.net.page = (p) => (p === "/haccp" ? '<script src="/_next/static/chunks/commun.js"></script>' : "x");
    for (let i = 0; i < 200; i++) w.store.set(`${ORIGIN}/_next/static/chunks/vieux${i}.js`, new Response("x"));
    await w.prepare(A);
    const files = [...w.store.keys()].filter((k) => k.includes("/_next/static/"));
    expect(files.length).toBeLessThanOrEqual(120);
    expect(files).toContain(`${ORIGIN}/_next/static/chunks/commun.js`);
  });

  it("les fichiers (PDF, exports) ne passent pas par la page de secours", async () => {
    w.net.up = false;
    expect(await w.open("/haccp/dossier/pdf")).toBeNull();
  });
});
