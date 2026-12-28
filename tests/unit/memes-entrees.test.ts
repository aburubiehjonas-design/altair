/** Mêmes données relues, même objet rendu (C10-098) : la moindre différence doit donner un nouvel objet. */
import { describe, expect, it } from "vitest";
import { CalculsGardes, MemesEntrees, contenuDe } from "@/lib/cache/memes-entrees";

const lecture = (plus: Record<string, unknown> = {}) => ({
  charges: [{ id: "a", montant: "12.00", fin: null }],
  postes: new Map([["loyer", "rent"]]),
  restaurants: new Set(["r1"]),
  jour: "2026-12-27",
  ...plus,
});

describe("mêmes entrées", () => {
  it("rend l'objet déjà connu quand tout est identique", () => {
    const m = new MemesEntrees<object>(10_000);
    const premiere = m.rendre("k", lecture());
    expect(m.rendre("k", lecture())).toBe(premiere);
    expect(m.rendre("autre demande", lecture())).not.toBe(premiere);
    expect(m.size).toBe(2);
  });

  it.each([
    ["un montant", { charges: [{ id: "a", montant: "12.01", fin: null }] }],
    ["une ligne de plus", { charges: [{ id: "a", montant: "12.00", fin: null }, { id: "b" }] }],
    ["un vide au lieu d'un texte", { charges: [{ id: "a", montant: "12.00", fin: "" }] }],
    ["une valeur absente au lieu d'un vide", { charges: [{ id: "a", montant: "12.00", fin: undefined }] }],
    ["une table de correspondance", { postes: new Map([["loyer", "energy"]]) }],
    ["un ensemble", { restaurants: new Set(["r2"]) }],
    ["le jour", { jour: "2026-12-28" }],
    ["un tableau vide au lieu d'une table vide", { postes: [] }],
    ["une table vide", { postes: new Map() }],
    ["un nombre au lieu d'un texte", { charges: [{ id: "a", montant: 12, fin: null }] }],
  ])("rend un nouvel objet si change : %s", (_nom, plus) => {
    const m = new MemesEntrees<object>(10_000);
    const avant = m.rendre("k", lecture());
    const neuve = lecture(plus);
    expect(m.rendre("k", neuve)).toBe(neuve);
    expect(neuve).not.toBe(avant);
    // La nouvelle remplace l'ancienne, qui ne revient pas.
    expect(m.rendre("k", lecture(plus))).toBe(neuve);
  });

  it("une nouvelle heure refait le calcul : jamais celui de la veille", () => {
    const m = new MemesEntrees<object>(10_000);
    const premiere = m.rendre("k", lecture(), new Date("2026-12-27T22:10:00Z"));
    expect(m.rendre("k", lecture(), new Date("2026-12-27T22:59:59Z"))).toBe(premiere);
    expect(m.rendre("k", lecture(), new Date("2026-12-27T23:00:00Z"))).not.toBe(premiere);
    expect(m.size).toBe(1);
  });

  it("une lecture figée se compare par identité, pas par contenu", () => {
    const m = new MemesEntrees<object>(10_000);
    const ventes = Object.freeze([{ ht: "1.00" }]);
    const premiere = m.rendre("k", { ventes });
    expect(m.rendre("k", { ventes })).toBe(premiere);
    expect(m.rendre("k", { ventes: Object.freeze([{ ht: "1.00" }]) })).not.toBe(premiere);
  });

  it("un objet qu'on ne sait pas comparer : rien n'est gardé", () => {
    class Opaque {
      #secret = 1;
      lire = () => this.#secret;
    }
    expect(contenuDe({ o: new Opaque() })).toBeNull();
    const m = new MemesEntrees<object>(10_000);
    m.rendre("k", lecture());
    const v = { o: new Opaque() };
    expect(m.rendre("k", v)).toBe(v);
    expect(m.size).toBe(0);
  });

  it("calcul long : fait une fois par lecture, une erreur n'est pas gardée (tour 110)", async () => {
    const g = new CalculsGardes<readonly string[]>(2);
    const l = {};
    await expect(g.lireLong(l, "k", () => Promise.reject(new Error("coupé")))).rejects.toThrow("coupé");
    const premier = await g.lireLong(l, "k", () => Promise.resolve(["2026-09"]));
    expect(await g.lireLong(l, "k", () => Promise.resolve(["autre"]))).toBe(premier);
    expect(await g.lireLong({}, "k", () => Promise.resolve(["autre"]))).toEqual(["autre"]);
    expect(Object.isFrozen(premier)).toBe(true);
  });

  it("taille bornée : les plus anciennement servies sortent", () => {
    const poids = contenuDe({ x: "a".repeat(100) })!.length;
    const m = new MemesEntrees<object>(poids * 2);
    const v = (l: string) => ({ x: l.repeat(100) });
    const a = m.rendre("a", v("a"));
    m.rendre("b", v("b"));
    expect(m.rendre("a", v("a"))).toBe(a);
    m.rendre("c", v("c"));
    expect(m.size).toBe(2);
    expect(m.rendre("a", v("a"))).toBe(a);
  });
});
