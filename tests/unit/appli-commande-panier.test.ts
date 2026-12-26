import { describe, expect, it, test } from "vitest";
import { amountAt, fromUnits, packKey, proposedFor, repack } from "@/lib/purchasing/cart-packs";
import { mergeCarts, sameCart, typedQuantity } from "@/lib/purchasing/cart-sync";
import { isRedirect, keptSends } from "@/lib/purchasing/offline-send";
import { parseReceptionDraft } from "@/lib/purchasing/reception-draft";

// Chantier appli Commande (23/12/2026) : quantités, panier partagé et saisies gardées sans réseau.
const it40 = {
  packSize: "40",
  packLabel: "Colis",
  suggested: "80",
  offers: [
    { supplierId: "a", packSize: "40", packLabel: "Colis" },
    { supplierId: "b", packSize: "20", packLabel: "Carton" },
    { supplierId: "c", packSize: null, packLabel: null },
  ],
};
const l = (itemId: string, amount = "1", supplierId = "a") => ({ itemId, supplierId, amount });

describe("Colis d'un fournisseur à l'autre", () => {
  it("garde la quantité réelle, pas le nombre de colis", () => {
    expect(amountAt(it40, "a", "b", "3")).toBe("6");
    expect(amountAt(it40, "b", "a", "3")).toBe("2"); // 60 → 2 colis de 40, arrondi au-dessus
    expect(amountAt(it40, "a", "c", "3")).toBe("120");
    expect(amountAt(it40, "a", "a", "1.5")).toBe("1.5");
  });
  it("la quantité proposée est ramenée aux colis du fournisseur", () => {
    expect(proposedFor(it40, "b")).toBe("4");
    expect(fromUnits(it40, "a", "80")).toBe("2");
    expect(proposedFor({ ...it40, suggested: null }, "b")).toBe("1");
  });
});

describe("Colis changé après l'ajout au panier (tour 57)", () => {
  const it = { ...it40, unit: "bouteille" };
  test("garde la quantité réelle, jamais le nombre de colis", () => {
    expect(repack(it, "a", "3", "bouteille|1")).toEqual({
      amount: "1",
      was: { amount: "3", size: "1", unit: "bouteille" },
    });
    expect(repack(it, "c", "2", "bouteille|12").amount).toBe("24");
    expect(repack(it, "b", "3", "bouteille|40").amount).toBe("6");
  });
  test("fût passé en litres : 3 fûts restent 3 colis", () => {
    const l = { ...it, unit: "L", offers: [{ supplierId: "a", packSize: "30.0000", packLabel: "Fût" }] };
    expect(repack(l, "a", "3", "fût|1").amount).toBe("3");
  });
  test("rien ne change : même colis, ancien panier sans colis noté, ou texte illisible", () => {
    for (const pack of [packKey("bouteille", "40.0000"), undefined, "", "bouteille", "bouteille|x"])
      expect(repack(it, "a", "3", pack)).toEqual({ amount: "3", was: null });
  });
});

describe("Quantité tapée", () => {
  it("un champ vide, une virgule seule ou zéro ne changent pas le panier", () => {
    for (const t of ["", ",", ".", "0", "0,", "0,00"]) expect(typedQuantity(t)).toBeNull();
  });
  it("normalise la saisie en un nombre que le serveur accepte", () => {
    expect(typedQuantity("12")).toBe("12");
    expect(typedQuantity("2,5")).toBe("2.5");
    expect(typedQuantity("5,")).toBe("5");
    expect(typedQuantity(",5")).toBe("0.5");
    expect(typedQuantity("012")).toBe("12");
  });
});

describe("Panier partagé", () => {
  it("réunit deux paniers sans perdre celui de l'autre appareil ni rendre un produit retiré ici", () => {
    const server = [l("x"), l("retire"), l("y", "9")];
    expect(mergeCarts(server, [l("y", "2"), l("z")], new Set(["retire", "y"]))).toEqual([l("x"), l("y", "2"), l("z")]);
  });
  it("commandé ou retiré sur l'autre téléphone : ne revient pas, sauf ligne modifiée ici depuis (tour 99)", () => {
    const seen = [l("commande"), l("change", "2"), l("suivi", "3")];
    const mine = [l("commande"), l("change", "5"), l("suivi", "3"), l("nouveau")];
    const base = new Set(["commande", "change", "suivi"]);
    expect(mergeCarts([l("suivi", "4")], mine, base, seen)).toEqual([l("change", "5"), l("suivi", "4"), l("nouveau")]);
  });
  it("compare le contenu, pas l'ordre", () => {
    expect(sameCart([l("x"), l("y")], [l("y"), l("x")])).toBe(true);
    expect(sameCart([l("x")], [l("x", "2")])).toBe(false);
  });
});

describe("Saisies gardées sur l'appareil", () => {
  const id = "6f1c2b9e-1d2a-4c3b-9e8f-0a1b2c3d4e5f";
  it("liste les réceptions et comptages en attente, avec leur écran", () => {
    const k = `altair.achats.envoi.reception.${id}`;
    expect(keptSends([k, `${k}.refus`, "altair.achats.vue", "altair.achats.envoi.autre.1"])).toEqual([
      {
        key: k,
        kind: "reception",
        path: `/achats/commandes/${id}`,
        href: `/achats/commandes/${id}#reception`,
        refused: true,
      },
    ]);
  });
  it("une redirection est un envoi réussi, une coupure non", () => {
    expect(isRedirect(Object.assign(new Error("x"), { digest: "NEXT_REDIRECT;push;/a;303;" }))).toBe(true);
    expect(isRedirect(new TypeError("Failed to fetch"))).toBe(false);
  });
  it("reprendre une réception ne remet pas les produits non validés à leur ancienne quantité (page 2 du bon lue depuis)", () => {
    const d = { vals: { a: { q: "9", p: "3" }, b: { q: "0", p: "2" } }, temps: {}, extra: {}, done: ["a"] };
    expect(parseReceptionDraft(JSON.stringify(d), ["a", "b"])!.vals).toEqual({ a: { q: "9", p: "3" } });
  });
  it("relit un brouillon de réception et ignore un texte illisible ou d'autres lignes", () => {
    const d = { vals: { a: { q: "2", p: "3" }, vieux: { q: "1", p: "1" } }, temps: { a: "4" }, extra: {}, done: ["a"] };
    expect(parseReceptionDraft(JSON.stringify(d), ["a", "b"])).toEqual({
      vals: { a: { q: "2", p: "3" } },
      temps: { a: "4" },
      extra: {},
      done: ["a"],
    });
    for (const raw of [null, "{", "null", "[]", JSON.stringify(d)]) expect(parseReceptionDraft(raw, ["b"])).toBeNull();
  });
});
