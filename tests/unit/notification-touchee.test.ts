import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

/** Alerte touchée (audit 360°, chantier 16, tour 28) : le vrai public/sw.js, avec un réseau et des fenêtres simulés. */
const ORIGIN = "https://altair.test";
type Handler = (e: Record<string, unknown>) => void;

function worker(fetchFake: (url: string, init?: RequestInit) => Promise<unknown>) {
  const on: Record<string, Handler> = {};
  const opened: string[] = [];
  const shown: { data: unknown }[] = [];
  const self = {
    location: new URL(ORIGIN),
    skipWaiting: () => {},
    registration: { showNotification: async (_t: string, o: { data: unknown }) => void shown.push(o) },
    clients: { matchAll: async () => [], openWindow: async (u: string) => opened.push(u) },
    addEventListener: (n: string, h: Handler) => void (on[n] = h),
  };
  vm.runInNewContext(readFileSync("public/sw.js", "utf8"), {
    self,
    caches: {},
    fetch: fetchFake,
    ...{ URL, Response, Headers, Request, AbortController, TypeError, Date, Set, Map, setTimeout, clearTimeout },
  });
  const fire = async (name: string, e: Record<string, unknown>) => {
    const first: { p?: Promise<unknown> } = {};
    on[name]!({ ...e, waitUntil: (p: Promise<unknown>) => void (first.p = p) });
    await first.p;
  };
  return { fire, opened, shown };
}

describe("alerte touchée", () => {
  const click = async (payload: object, net: Parameters<typeof worker>[0]) => {
    const w = worker(net);
    await w.fire("push", { data: { json: () => payload } });
    await w.fire("notificationclick", { notification: { close: () => {}, data: w.shown[0]!.data } });
    return w.opened;
  };

  it("dit au serveur qu'elle est lue, puis ouvre sa page", async () => {
    const asked: string[] = [];
    const opened = await click({ title: "Écart", href: "/haccp", notice: "abc" }, async (u, init) => {
      asked.push(`${init?.method} ${u}`);
    });
    expect(asked).toEqual(["POST /api/notifications/lue?n=abc"]);
    expect(opened).toEqual([`${ORIGIN}/haccp`]);
  });

  it("déconnecté : l'alerte reste dans l'adresse, pour être lue après la connexion (C16-132)", async () => {
    expect(await click({ title: "a", href: "/haccp?e=1#x", notice: "abc" }, async () => ({ status: 401 }))).toEqual([
      `${ORIGIN}/haccp?e=1&avis=abc#x`,
    ]);
  });

  it("sans réseau ou sans réponse : la page s'ouvre quand même", async () => {
    expect(
      await click({ title: "a", href: "/haccp", notice: "abc" }, () => Promise.reject(new Error("coupé"))),
    ).toEqual([`${ORIGIN}/haccp`]);
    expect(await click({ title: "a", href: "/haccp", notice: "abc" }, () => new Promise(() => {}))).toEqual([
      `${ORIGIN}/haccp`,
    ]);
  });
});
