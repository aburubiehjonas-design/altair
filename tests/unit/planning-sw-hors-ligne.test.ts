import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

/** Appli PLANNING sans réseau (chantier du 23/12, tour 4) : le vrai public/sw.js, avec un cache, un réseau et une date simulés. */
const ORIGIN = "https://altair.test";
type Handler = (e: Record<string, unknown>) => void;

function phone(today = "2026-12-23T17:00:00Z") {
  const clock = { now: Date.parse(today) };
  class FakeDate extends Date {
    constructor(v?: number | string) {
      super(v ?? clock.now);
    }
    static override now() {
      return clock.now;
    }
  }
  const store = new Map<string, Response>();
  const abs = (k: unknown) => new URL(typeof k === "string" ? k : (k as { url: string }).url, ORIGIN).href;
  const fetchFake = async (r: unknown, opts?: { signal?: AbortSignal }) => {
    const url = abs(r);
    if (net.state === "coupé") throw new TypeError("Failed to fetch");
    if (net.state === "muet")
      return new Promise<Response>((_, ko) =>
        opts?.signal?.addEventListener("abort", () => ko(new DOMException("coupé", "AbortError"))),
      );
    const punchOff = net.noPhone && new URL(url).pathname === "/mon-planning/pointer";
    const landed = net.loggedOut ? `${ORIGIN}/login` : punchOff ? `${ORIGIN}/mon-planning` : url;
    const u = new URL(url);
    const res = new Response(
      `${net.who} ${u.pathname}${u.search} <script src="/_next/static/chunks/app.js"></script>`,
      {
        headers: { "content-type": "text/html", date: new Date(clock.now).toUTCString() },
      },
    );
    Object.defineProperty(res, "url", { value: landed });
    Object.defineProperty(res, "redirected", { value: landed !== url });
    return res;
  };
  const net = { state: "ok" as "ok" | "coupé" | "muet", loggedOut: false, noPhone: false, who: "Lou" };
  const cache = {
    keys: async () => [...store.keys()].map((url) => ({ url })),
    match: async (k: unknown) => store.get(abs(k))?.clone(),
    put: async (k: unknown, r: Response) => void store.set(abs(k), r),
    add: async (k: unknown) => void store.set(abs(k), await fetchFake(k)),
    delete: async (k: unknown) => store.delete(abs(k)),
  };
  const on: Record<string, Handler[]> = {};
  const self = {
    location: new URL(ORIGIN),
    skipWaiting: () => {},
    clients: { claim: async () => {} },
    addEventListener: (n: string, h: Handler) => void (on[n] ??= []).push(h),
  };
  vm.runInNewContext(readFileSync("public/sw.js", "utf8"), {
    self,
    caches: { open: async () => cache, keys: async () => [], delete: async () => store.clear() },
    fetch: fetchFake,
    addEventListener: self.addEventListener,
    ...{ URL, Response, Headers, Request, AbortController, TypeError, Set, Map, clearTimeout, Date: FakeDate },
    // Les délais (Wi-Fi sans internet) sont rendus tout de suite.
    setTimeout: (f: () => void) => setTimeout(f, 5),
  });
  const send = async (data: unknown, extra: Record<string, unknown> = {}) => {
    const wait: Promise<unknown>[] = [];
    for (const h of on.message!) h({ data, waitUntil: (p: Promise<unknown>) => wait.push(p), ...extra });
    await Promise.all(wait);
  };
  const open = async (path: string, clientId = "page") => {
    let out: Promise<Response> | undefined;
    on.fetch![0]!({
      request: { method: "GET", mode: "navigate", url: ORIGIN + path, headers: new Headers(), referrer: "" },
      resultingClientId: clientId,
      respondWith: (r: Promise<Response>) => (out = r),
      waitUntil: () => {},
    });
    const res = await out!;
    return { status: res.status, text: await res.text() };
  };
  /** Lien touché dans l'appli ; `null` : la demande attend toujours. */
  const link = async (path: string, from: string) => {
    let out: Promise<Response> | undefined;
    on.fetch![0]!({
      request: {
        method: "GET",
        mode: "cors",
        url: `${ORIGIN}${path}${path.includes("?") ? "&" : "?"}_rsc=1a2b`,
        headers: new Headers({ RSC: "1" }),
        referrer: ORIGIN + from,
      },
      respondWith: (r: Promise<Response>) => (out = r),
      waitUntil: () => {},
    });
    if (!out) return "réseau";
    const res = await Promise.race([out, new Promise<null>((ok) => setTimeout(() => ok(null), 60))]);
    return res && (res.type === "error" ? "échec" : "réponse");
  };
  const fromCopy = async (id: string) => {
    let answer: unknown;
    await send("copie-gardee", { source: { id }, ports: [{ postMessage: (v: unknown) => (answer = v) }] });
    return answer;
  };
  return { net, clock, store, open, link, fromCopy, keep: () => send("garder-planning") };
}

describe("service worker : planning du salarié sans réseau", () => {
  it("l'adresse d'ouverture de l'appli rend le planning gardé, avec ses fichiers", async () => {
    const p = phone();
    await p.keep();
    p.net.state = "coupé";
    for (const path of ["/", "/planning", "/moi", "/mon-planning"])
      expect((await p.open(path)).text).toContain("Lou /mon-planning");
    expect([...p.store.keys()]).toContain(`${ORIGIN}/_next/static/chunks/app.js`);
  });

  it("garde cette semaine et la suivante ; une autre semaine le dit au lieu de montrer la semaine en cours", async () => {
    const p = phone();
    await p.keep();
    p.net.state = "coupé";
    expect((await p.open("/mon-planning?date=2026-12-28")).text).toContain("date=2026-12-28");
    const other = await p.open("/mon-planning?date=2027-01-04");
    expect(other.text).toContain("Semaine non gardée");
    // 200 : l'appli Android remplacerait une réponse en erreur par son propre écran.
    expect(other.status).toBe(200);
  });

  it("le lundi suivant, la copie de la nouvelle semaine s'ouvre", async () => {
    const p = phone();
    await p.keep();
    p.net.state = "coupé";
    p.clock.now = Date.parse("2026-12-28T06:00:00Z");
    expect((await p.open("/planning")).text).toContain("date=2026-12-28");
  });

  it("Wi-Fi sans internet : la copie s'affiche et la page sait qu'elle vient de la copie", async () => {
    const p = phone();
    await p.keep();
    expect((await p.open("/mon-planning", "directe")).text).toContain("Lou");
    p.net.state = "muet";
    expect((await p.open("/planning", "copie")).text).toContain("Lou /mon-planning");
    expect(await p.fromCopy("copie")).toBe(true);
    expect(await p.fromCopy("directe")).toBe(false);
  });

  it("Wi-Fi sans internet, lien vers un écran gardé : l'attente s'arrête et la copie s'ouvre (tour 198)", async () => {
    const p = phone();
    await p.keep();
    expect(await p.link("/mon-planning?date=2026-12-28", "/mon-planning")).toBe("réponse");
    p.net.state = "muet";
    expect(await p.link("/mon-planning?date=2026-12-28", "/mon-planning")).toBe("échec");
    expect(await p.link("/mon-planning", "/mon-planning/heures")).toBe("échec");
    expect(await p.link("/mon-planning/pointer", "/mon-planning")).toBe("échec");
    // Semaine non gardée, ou même écran relu en arrière-plan : la page affichée reste en place.
    expect(await p.link("/mon-planning?date=2027-02-01", "/mon-planning")).toBeNull();
    expect(await p.link("/mon-planning/pointer", "/mon-planning/pointer")).toBeNull();
    expect(await p.link("/mon-planning/heures", "/mon-planning")).toBe("réseau");
  });

  it("une page qui a besoin de réseau propose le planning gardé, seulement s'il existe", async () => {
    const p = phone();
    p.net.state = "coupé";
    expect((await p.open("/mon-planning/heures")).text).not.toContain("Voir mon planning gardé");
    expect((await p.open("/mon-planning")).text).toContain("Ouvrez une fois Mon planning avec du réseau");
    p.net.state = "ok";
    await p.keep();
    p.net.state = "coupé";
    expect((await p.open("/mon-planning/heures")).text).toContain("Voir mon planning gardé");
  });

  it("l'écran Pointer s'ouvre sans réseau, même jamais ouvert ; pas avec le code d'une borne (tour 154)", async () => {
    const p = phone();
    await p.keep();
    p.net.state = "coupé";
    expect((await p.open("/mon-planning/pointer", "copie")).text).toContain("Lou /mon-planning/pointer");
    expect(await p.fromCopy("copie")).toBe(true);
    expect((await p.open("/mon-planning/pointer?b=1&t=2")).text).toContain("Cette page a besoin de réseau");
  });

  it("pointage au téléphone coupé par le restaurant : la copie de l'écran Pointer est retirée", async () => {
    const p = phone();
    await p.keep();
    p.net.noPhone = true;
    await p.open("/mon-planning/pointer");
    p.net.state = "coupé";
    expect((await p.open("/mon-planning/pointer")).text).toContain("Cette page a besoin de réseau");
    expect((await p.open("/mon-planning")).text).toContain("Lou /mon-planning");
  });

  it("la page tout juste ouverte n'est pas redemandée au serveur, une plus ancienne si (tour 258)", async () => {
    const p = phone();
    await p.open("/mon-planning");
    p.net.who = "Lou relu";
    await p.keep();
    p.net.state = "coupé";
    expect((await p.open("/mon-planning")).text).not.toContain("relu");
    expect((await p.open("/mon-planning?date=2026-12-28")).text).toContain("relu");
    p.net.state = "ok";
    p.clock.now += 60_000;
    await p.keep();
    p.net.state = "coupé";
    expect((await p.open("/mon-planning")).text).toContain("relu");
  });

  it("téléphone jamais reconnecté : au bout de 14 jours la copie ne s'ouvre plus et s'efface (tour 257)", async () => {
    const p = phone();
    await p.keep();
    p.net.state = "coupé";
    p.clock.now += 13 * 86_400_000;
    expect((await p.open("/mon-planning")).text).toContain("Lou /mon-planning");
    p.clock.now += 2 * 86_400_000;
    for (const path of ["/planning", "/mon-planning", "/mon-planning?date=2026-12-21"])
      expect((await p.open(path)).text).not.toContain("Lou");
    expect((await p.open("/mon-planning/heures")).text).not.toContain("Voir mon planning gardé");
    expect([...p.store.keys()].filter((k) => new URL(k).pathname === "/mon-planning")).toHaveLength(1);
  });

  it("session terminée : la copie est effacée", async () => {
    const p = phone();
    await p.keep();
    p.net.loggedOut = true;
    await p.keep();
    expect(p.store.size).toBe(0);
  });

  it.each(["coupé", "muet"] as const)(
    "l'aide, réseau %s : les urgences et leurs numéros (chantier 17, tour 209)",
    async (etat) => {
      const p = phone();
      await p.keep();
      p.net.state = etat;
      for (const [path, planning] of [
        ["/mon-planning/aide?q=je%20me%20suis%20br%C3%BBl%C3%A9", true],
        ["/aide", false],
      ] as const) {
        const r = await p.open(path);
        expect(r.status).toBe(200);
        for (const n of ["15", "17", "18", "112"]) expect(r.text).toContain(`href="tel:${n}"`);
        expect(r.text).toContain("Sous l'eau du robinet");
        expect(r.text.includes("Voir mon planning gardé")).toBe(planning);
      }
    },
  );

  it("l'aide avec du réseau s'ouvre normalement, et n'est pas gardée", async () => {
    const p = phone();
    expect((await p.open("/aide")).text).toContain("Lou /aide");
    expect([...p.store.keys()].some((k) => k.includes("aide"))).toBe(false);
  });
});
