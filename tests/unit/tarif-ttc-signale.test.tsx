import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { PriceImportState } from "@/app/(app)/fournisseurs/[id]/tarifs/actions";
import { PriceSummary } from "@/app/(app)/fournisseurs/[id]/tarifs/price-preview-parts";

vi.mock("@/app/(app)/fournisseurs/[id]/tarifs/actions", () => ({}));

const state = (price: string, notHt: boolean): Extract<PriceImportState, { status: "preview" }> => ({
  status: "preview",
  supplierId: "s",
  supplierName: null,
  fileName: "tarif.csv",
  effectiveDate: "2026-12-30",
  basis: "unit",
  accounts: [],
  columns: { ref: null, name: "Produit", price, unit: null },
  headerLine: 1,
  sheets: [],
  priceColumns: null,
  notHt,
  vatOptions: [],
  rows: [],
});

it("un tarif qui n'a que des prix TTC le dit avant d'enregistrer (C12-401)", () => {
  const seen = (price: string, notHt: boolean) =>
    renderToStaticMarkup(<PriceSummary state={state(price, notHt)} t="10" onCheck={() => {}} />)
      .replace(/&#x27;/g, "'")
      .replace(/\s/g, " ");
  expect(seen("Prix TTC", true)).toContain("La colonne « Prix TTC » n'est pas un prix d'achat HT");
  expect(seen("Prix HT", false)).not.toContain("data-price-not-ht");
});
