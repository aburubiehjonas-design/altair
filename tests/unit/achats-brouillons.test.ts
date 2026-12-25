import { describe, expect, it } from "vitest";
import {
  invoiceDraftKey,
  parseCreditDraft,
  parseTemplateDraft,
  invoiceDraftWorthKeeping,
  parseInvoiceDraft,
  parseOrderDraft,
} from "@/lib/purchasing/form-drafts";
import { pendingCountDraft, readCountDraft, writeCountDraft } from "@/lib/stock/count-draft";
import { frPct } from "@/lib/ui/quantity-input";
import { proposedDelivery } from "@/lib/purchasing/order-day";

const vide = { packs: "", units: "" };

describe("comptage d'inventaire gardé sur l'appareil (C03-082)", () => {
  it("ne garde que les produits touchés : la zone comptée par un collègue n'est jamais renvoyée vide", () => {
    const raw = writeCountDraft({ tomate: { packs: "", units: "3" } });
    // Entre-temps, un collègue a compté le vin : il est enregistré, et absent du brouillon.
    const enregistre = { tomate: vide, vin: { packs: "", units: "12" } };
    expect(pendingCountDraft(readCountDraft(raw), enregistre, new Set())).toEqual({
      tomate: { packs: "", units: "3" },
    });
  });

  it("ancienne sauvegarde de toute la liste : les lignes vides sont écartées", () => {
    const ancien = JSON.stringify({ tomate: { packs: "", units: "3" }, vin: vide });
    const enregistre = { tomate: vide, vin: { packs: "", units: "12" } };
    expect(pendingCountDraft(readCountDraft(ancien), enregistre, new Set())).toEqual({
      tomate: { packs: "", units: "3" },
    });
  });

  it("une ligne vidée exprès reste à reprendre", () => {
    const raw = writeCountDraft({ vin: vide });
    expect(pendingCountDraft(readCountDraft(raw), { vin: { packs: "", units: "12" } }, new Set())).toEqual({
      vin: vide,
    });
  });

  it("rien n'est proposé pendant la saisie, ni pour un produit déjà enregistré ou inconnu", () => {
    const kept = { tomate: { packs: "", units: "3" }, supprime: { packs: "1", units: "" } };
    expect(pendingCountDraft(kept, { tomate: vide }, new Set(["tomate"]))).toBeNull();
    expect(pendingCountDraft(kept, { tomate: { packs: "", units: "3" } }, new Set())).toBeNull();
  });

  it("vide ou illisible : rien", () => {
    for (const raw of [null, "", "{", "[]", "null", '{"a":1}']) expect(readCountDraft(raw)).toEqual({});
    expect(writeCountDraft({})).toBeNull();
  });
});

describe("facture commencée sur l'appareil (C03-092)", () => {
  const known = {
    suppliers: new Set(["s1"]),
    establishments: new Set(["e1"]),
    fields: ["establishmentId", "invoiceNumber"],
  };
  const line = {
    label: "Beurre",
    category: "food",
    quantity: "2",
    unit: "sachet",
    unitPriceHt: "9,10",
    vatRate: "0.055",
    trackPrice: false,
  };

  it("reprend le numéro, le fournisseur et les lignes", () => {
    const d = parseInvoiceDraft(
      JSON.stringify({
        supplierId: "s1",
        head: { invoiceNumber: "F1", establishmentId: "e1", autre: "x" },
        lines: [line],
      }),
      known,
    );
    expect(d).toEqual({ supplierId: "s1", head: { invoiceNumber: "F1", establishmentId: "e1" }, lines: [line] });
  });

  it("fournisseur ou établissement devenu inconnu : à rechoisir, jamais deviné", () => {
    const d = parseInvoiceDraft(
      JSON.stringify({ supplierId: "parti", head: { establishmentId: "parti" }, lines: [line] }),
      known,
    );
    expect(d?.supplierId).toBe("");
    expect(d?.head).toEqual({});
  });

  it("vide ou illisible : rien ; une clé par personne et par société", () => {
    for (const raw of [null, "{", "[]", '{"lines":[{"label":""}]}']) expect(parseInvoiceDraft(raw, known)).toBeNull();
    expect(
      invoiceDraftWorthKeeping({ supplierId: "s1", head: {}, lines: [{ ...line, label: "", unitPriceHt: "" }] }),
    ).toBe(false);
    expect(
      new Set([
        invoiceDraftKey("o", "u"),
        invoiceDraftKey("o", "v"),
        invoiceDraftKey("p", "u"),
        invoiceDraftKey("o", "u", "commande"),
      ]).size,
    ).toBe(4);
  });
});

describe("bon de commande quitté sans enregistrer (C03-093)", () => {
  const raw = JSON.stringify({
    base: "v1",
    head: { expectedDate: "2026-12-28", comment: "avant 10 h" },
    values: { a: { amount: "2", price: "1,5" }, supprime: { amount: "1", price: "1" } },
  });
  it("reprend les lignes connues", () => {
    expect(parseOrderDraft(raw, "v1", (id) => (id === "a" ? "kg|1" : null))).toEqual({
      head: { expectedDate: "2026-12-28", comment: "avant 10 h" },
      values: { a: { amount: "2", price: "1,5" } },
    });
  });
  it("bon changé entre-temps par quelqu'un d'autre : le brouillon n'est pas proposé", () => {
    expect(parseOrderDraft(raw, "v2", () => "kg|1")).toBeNull();
  });
  it("produit passé du fût au litre entre-temps : sa ligne n'est pas reprise", () => {
    const d = JSON.stringify({
      base: "v1",
      head: {},
      values: { a: { amount: "3", price: "90" }, b: { amount: "1", price: "2" } },
      units: { a: "fût|1", b: "kg|1" },
    });
    expect(parseOrderDraft(d, "v1", (id) => (id === "a" ? "L|30" : "kg|1"))?.values).toEqual({
      b: { amount: "1", price: "2" },
    });
  });
});

describe("demande d'avoir et commande récurrente quittées sans enregistrer (tour 92)", () => {
  it("reprend les lignes tant que la page propose la même chose", () => {
    const value = {
      head: { establishmentId: "e1", supplierId: "s1", name: "Lundi" },
      days: [1, 4],
      lines: [{ itemId: "a", amount: "2,5" }],
    };
    const raw = JSON.stringify({ base: "b1", value });
    expect(parseTemplateDraft(raw, "b1")).toEqual(value);
    expect(parseTemplateDraft(raw, "b2")).toBeNull();
    expect(parseTemplateDraft("{", "b1")).toBeNull();
  });
  it("garde le motif, les prix et le retrait du stock d'une demande d'avoir", () => {
    const line = {
      itemId: null,
      label: "Colis abîmé",
      unit: "colis",
      category: "food",
      reason: "abime",
      quantity: "1",
      unitPriceHt: "9,10",
      note: "carton ouvert",
      expectedUnitPriceHt: "",
      deliveredUnitPriceHt: "",
    };
    const value = {
      head: { establishmentId: "e1", supplierId: "s1", requestDate: "2026-12-25", comment: "" },
      removeFromStock: true,
      lines: [line],
    };
    expect(parseCreditDraft(JSON.stringify({ base: "[]", value }), "[]")).toEqual(value);
    expect(parseCreditDraft(null, "[]")).toBeNull();
  });
});

describe("date proposée pour une commande (C03-089)", () => {
  // Jeudi 24/12/2026 à 11 h, heure de Paris.
  const now = new Date("2026-12-24T10:00:00Z");
  it("saute les jours sans livraison", () => {
    // Livre le lundi et le jeudi, délai d'un jour : lundi 28, pas vendredi 25.
    expect(proposedDelivery({ deliveryDays: [1, 4], orderCutoff: null, leadTimeDays: 1 }, now)).toBe("2026-12-28");
  });
  it("tient compte de l'heure limite", () => {
    expect(proposedDelivery({ deliveryDays: null, orderCutoff: "10:00", leadTimeDays: 1 }, now)).toBe("2026-12-26");
    expect(proposedDelivery({ deliveryDays: null, orderCutoff: "12:00", leadTimeDays: 1 }, now)).toBe("2026-12-25");
  });
  it("sans rythme renseigné : demain", () => {
    expect(proposedDelivery({ deliveryDays: null, orderCutoff: null, leadTimeDays: null }, now)).toBe("2026-12-25");
  });
});

describe("frais de livraison en % (C03-081)", () => {
  it("la valeur relue est celle qui a été saisie, donc acceptée à l'enregistrement suivant", () => {
    for (const [base, saisie] of [
      ["0.0350", "3,5"],
      ["0.0700", "7"],
      ["0.0290", "2,9"],
      ["0.1400", "14"],
    ] as const)
      expect(frPct(base)).toBe(saisie);
  });
});
