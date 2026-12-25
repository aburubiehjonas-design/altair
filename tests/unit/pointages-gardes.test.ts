import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { envoyerGardes, garder, readKept, readRefus, reprendreAncienne } from "@/lib/web/pointages-gardes";

const MOI = "u1";
const geste = (societe: string, kind: "in" | "out" = "in") => ({
  societe,
  establishmentId: "e1",
  kind,
  at: "2026-12-25T21:30:00.000Z",
  position: null,
  signature: "data:image/png;base64,AA",
});
const repond = (corps: (items: { id: string }[]) => unknown, status = 200) =>
  vi.fn(async (_url: string, init: { body: string }) =>
    Response.json(corps((JSON.parse(init.body) as { items: { id: string }[] }).items), { status }),
  );

beforeEach(() => {
  const m = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  });
  vi.stubGlobal("navigator", { onLine: true });
});
afterEach(() => vi.unstubAllGlobals());

describe("pointages gardés sur le téléphone sans réseau", () => {
  it("envoie la file, puis la vide", async () => {
    expect(garder(MOI, geste("A"))).toBe(true);
    garder(MOI, geste("A", "out"));
    const f = repond((items) => ({ done: items.map((x) => x.id), rejected: [] }));
    vi.stubGlobal("fetch", f);
    // Deux écrans demandent en même temps : un seul envoi.
    const [a, b] = await Promise.all([envoyerGardes(MOI, "A"), envoyerGardes(MOI, "A")]);
    expect([a.envoyes, b.envoyes, f.mock.calls.length]).toEqual([2, 2, 1]);
    expect(readKept(MOI)).toEqual([]);
  });

  it("n'envoie jamais le pointage d'une société depuis l'autre", async () => {
    garder(MOI, geste("A"));
    garder(MOI, geste("B"));
    const f = repond((items) => ({ done: items.map((x) => x.id), rejected: [] }));
    vi.stubGlobal("fetch", f);
    expect((await envoyerGardes(MOI, "B")).envoyes).toBe(1);
    expect(readKept(MOI).map((x) => x.societe)).toEqual(["A"]);
  });

  it("garde le motif d'un refus et l'heure du geste", async () => {
    garder(MOI, geste("A", "out"));
    vi.stubGlobal(
      "fetch",
      repond((items) => ({ done: [], rejected: [{ id: items[0]!.id, message: "Trop ancien." }] })),
    );
    expect((await envoyerGardes(MOI, "A")).refuses).toBe(1);
    expect(readKept(MOI)).toEqual([]);
    expect(readRefus(MOI)[0]!.text).toBe("« Départ » du 25/12 à 22 h 30 : Trop ancien.");
  });

  it("laisse la file intacte sans réseau, en panne ou déconnecté", async () => {
    garder(MOI, geste("A"));
    vi.stubGlobal(
      "fetch",
      repond(() => ({ error: "session" }), 401),
    );
    expect((await envoyerGardes(MOI, "A")).deconnecte).toBe(true);
    vi.stubGlobal(
      "fetch",
      repond(() => ({}), 500),
    );
    expect(await envoyerGardes(MOI, "A")).toEqual({ envoyes: 0, refuses: 0, deconnecte: false });
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    vi.stubGlobal("navigator", { onLine: false });
    await envoyerGardes(MOI, "A");
    expect(f).not.toHaveBeenCalled();
    expect(readKept(MOI)).toHaveLength(1);
  });

  it("reprend la file commune d'avant la v0.866", () => {
    localStorage.setItem("altair.pointage.telephone.hors-ligne", JSON.stringify([{ id: "x", ...geste("A") }]));
    reprendreAncienne(MOI);
    reprendreAncienne(MOI);
    expect(readKept(MOI).map((x) => x.id)).toEqual(["x"]);
  });
});
