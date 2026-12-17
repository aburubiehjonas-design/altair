import { describe, expect, it } from "vitest";
import { barcodeOrNull, cleanReference, referencesToLearn, type LearnCandidate } from "@/lib/stock/reference-learning";

const SUP = "sup-1";
const c = (over: Partial<LearnCandidate>): LearnCandidate => ({
  itemId: "i1",
  score: 1,
  docReference: null,
  itemBarcode: null,
  itemSupplierRef: null,
  itemDefaultSupplierId: SUP,
  ...over,
});

describe("Apprentissage des références lues sur un bon de livraison", () => {
  it("code-barres à clé valide (forme EAN-13), sinon référence fournisseur plausible", () => {
    expect(barcodeOrNull("3760000000017")).toBe("3760000000017");
    expect(barcodeOrNull("3760000000018")).toBeNull();
    expect(barcodeOrNull("TOM1")).toBeNull();
    expect(cleanReference(" tom1 ")).toBe("TOM1");
    expect([cleanReference("AB"), cleanReference("TOMATE"), cleanReference("REF#1")]).toEqual([null, null, null]);
  });

  it("apprend seulement sur un rapprochement fort par libellé et un champ vide", () => {
    const out = referencesToLearn(
      [
        c({ itemId: "a", docReference: "3760000000017" }),
        c({ itemId: "b", docReference: "SAL2", score: 0.9 }),
        c({ itemId: "c", docReference: "PER3", score: 0.7 }),
        c({ itemId: "d", docReference: "TOM1", score: 1.01 }),
        c({ itemId: "e", docReference: "3760000000024", itemBarcode: "3760000000031" }),
        c({ itemId: "f", docReference: "CIT4", itemSupplierRef: "X-9" }),
        c({ itemId: "g", docReference: "OIG5", itemDefaultSupplierId: "autre" }),
        c({ itemId: "h", docReference: "OIG6", itemDefaultSupplierId: null }),
        c({ itemId: "k", docReference: "3760000000018" }),
      ],
      SUP,
      new Set(),
    );
    expect(out).toEqual([
      { itemId: "a", kind: "barcode", code: "3760000000017" },
      { itemId: "b", kind: "supplier_ref", code: "SAL2" },
      { itemId: "h", kind: "supplier_ref", code: "OIG6" },
    ]);
  });

  it("code déjà porté par un autre produit ou lu sur deux lignes : rien", () => {
    expect(referencesToLearn([c({ docReference: "3760000000017" })], SUP, new Set(["3760000000017"]))).toEqual([]);
    expect(
      referencesToLearn(
        [c({ itemId: "a", docReference: "SAL2" }), c({ itemId: "b", docReference: "sal2" })],
        SUP,
        new Set(),
      ),
    ).toEqual([]);
  });
});
