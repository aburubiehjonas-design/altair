import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { D } from "@/lib/finance";
import {
  buildMercurialeExport,
  frDecimal,
  parseExportRequest,
  pdfEuros,
  renderExportPdf,
  type ExportOfferRow,
} from "@/lib/purchasing/mercuriale-export";

const S1 = "11111111-1111-1111-1111-111111111111",
  S2 = "22222222-2222-2222-2222-222222222222";
const row = (o: {
  id: string;
  item: string;
  sup: string;
  supName: string;
  fam: string | null;
  price: string;
  qty: string;
  norm: string | null;
  hidden?: boolean;
  ref?: string;
}): ExportOfferRow => ({
  offer: {
    id: o.id,
    itemId: o.item,
    supplierId: o.sup,
    supplierRef: o.ref ?? null,
    label: null,
    priceHt: o.price,
    contentQuantity: o.qty,
    contentUnit: "kg",
    priceDate: "2026-12-01",
    hiddenAt: o.hidden ? new Date() : null,
  },
  supplierName: o.supName,
  itemName: `Produit ${o.item}`,
  family: o.fam,
  base: { unit: "kg", label: "par kg" },
  normalized: o.norm ? new D(o.norm) : null,
});
// Données fictives uniquement.
const rows = [
  row({
    id: "a",
    item: "A",
    sup: S1,
    supName: "Fournisseur Un",
    fam: "Crèmerie",
    price: "10.000000",
    qty: "2.0000",
    norm: "5",
    ref: "R1",
  }),
  row({
    id: "b",
    item: "A",
    sup: S2,
    supName: "Fournisseur Deux",
    fam: "Crèmerie",
    price: "8.000000",
    qty: "2.0000",
    norm: "4",
  }),
  row({
    id: "c",
    item: "B",
    sup: S2,
    supName: "Fournisseur Deux",
    fam: null,
    price: "3.500000",
    qty: "1.0000",
    norm: null,
  }),
  row({
    id: "d",
    item: "C",
    sup: S1,
    supName: "Fournisseur Un",
    fam: "Épicerie",
    price: "1.000000",
    qty: "1.0000",
    norm: "0.5",
    hidden: true,
  }),
  row({
    id: "e",
    item: "C",
    sup: S2,
    supName: "Fournisseur Deux",
    fam: "Épicerie",
    price: "2.000000",
    qty: "1.0000",
    norm: "2",
  }),
];
const ctx = { today: "2026-12-12", establishment: "Restaurant exemple" };

describe("export des mercuriales", () => {
  it("lit les paramètres et refuse les valeurs inconnues", () => {
    expect(parseExportRequest(new URLSearchParams("quoi=fournisseur&fournisseur=" + S1 + "&format=pdf"))).toMatchObject(
      { scope: "fournisseur", supplierId: S1, format: "pdf", detail: "references" },
    );
    expect(parseExportRequest(new URLSearchParams("quoi=fournisseur"))).toBeNull();
    expect(parseExportRequest(new URLSearchParams("format=exe"))).toBeNull();
    expect(parseExportRequest(new URLSearchParams("quoi=famille"))).toBeNull();
  });
  it("exporte la mercuriale d'un seul fournisseur, prix sans flottant", () => {
    const t = buildMercurialeExport(rows, { scope: "fournisseur", supplierId: S1, detail: "references" }, ctx)!;
    expect(t.rows).toHaveLength(2);
    expect(t.head[0]).toBe("Référence"); // le nom du fournisseur est dans le titre
    expect(t.rows.find((r) => r[0] === "R1")![4]).toBe("10");
    expect(t.title).toBe("Mercuriale Fournisseur Un");
    expect(t.fileBase).toBe("mercuriale-fournisseur-un-2026-12-12");
  });
  it("refuse un fournisseur qui n'est pas dans le compte", () => {
    expect(
      buildMercurialeExport(
        rows,
        { scope: "fournisseur", supplierId: "33333333-3333-3333-3333-333333333333", detail: "references" },
        ctx,
      ),
    ).toBeNull();
  });
  it("filtre par catégorie, « Autres » pour les produits sans famille", () => {
    expect(
      buildMercurialeExport(rows, { scope: "famille", family: "Autres", detail: "references" }, ctx)!.rows,
    ).toHaveLength(1);
    expect(
      buildMercurialeExport(rows, { scope: "famille", family: "Crèmerie", detail: "references" }, ctx)!.rows,
    ).toHaveLength(2);
  });
  it("meilleur prix par produit : le moins cher visible, « Donnée manquante » sans prix comparé", () => {
    const t = buildMercurialeExport(rows, { scope: "tout", detail: "produits" }, ctx)!;
    const byName = new Map(t.rows.map((r) => [r[0], r]));
    expect(byName.get("Produit A")![4]).toBe("Fournisseur Deux");
    expect(byName.get("Produit A")![10]).toBe("2");
    expect(byName.get("Produit B")![2]).toBe("Donnée manquante");
    expect(byName.get("Produit C")![4]).toBe("Fournisseur Deux"); // l'offre masquée passe après
  });
  it("formate les décimaux à la française", () => {
    expect(frDecimal("12.345678", 4)).toBe("12,3457");
    expect(frDecimal("3.500000", 4)).toBe("3,5");
    expect(pdfEuros("1234,5")).toBe("1 234,50 €");
  });
  it("produit un PDF valide", async () => {
    const t = buildMercurialeExport(rows, { scope: "tout", detail: "references" }, ctx)!;
    const pdf = await renderExportPdf(t);
    expect(new TextDecoder().decode(pdf.slice(0, 5))).toBe("%PDF-");
  });
  it("fiche fournisseur : sa mercuriale s'exporte en Excel, CSV et PDF (demande de Jonas, 26/12/2026)", () => {
    const page = readFileSync("src/app/(app)/fournisseurs/[id]/mercuriale.tsx", "utf8");
    const lien = /href=\{`\/achats\/mercuriales\/export(\?[^`]*)`\}/.exec(page)![1]!;
    for (const format of ["xlsx", "csv", "pdf"]) {
      expect(page).toContain(`${format}: "`);
      const r = parseExportRequest(new URLSearchParams(lien.replace("${sup.id}", S1).replace("${f}", format)));
      expect(r).toMatchObject({ scope: "fournisseur", supplierId: S1, detail: "references", format });
      expect(buildMercurialeExport(rows, r!, ctx)!.title).toBe("Mercuriale Fournisseur Un");
    }
  });
});
