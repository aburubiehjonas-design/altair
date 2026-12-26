/** Tarif photographié : une référence lue avec un O pour un 0 retrouve son produit, sans jamais prendre celui d'une autre ligne. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct } from "@/lib/services/purchasing/products";
import { previewPriceList } from "@/lib/services/purchasing/price-import";
import { priceRowsFromText } from "@/lib/imports/price-list-text";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let sup: string, veau: string, bavette: string;
const product = async (name: string, supplierRef: string | null) =>
  (
    await createProduct(A.ctx, {
      name,
      unit: "kg",
      category: "food",
      defaultSupplierId: sup,
      ...(supplierRef ? { supplierRef } : {}),
    })
  ).id;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("TarifPhoto");
  sup = (await createSupplier(A.ctx, { name: "Boucher photo" })).id;
  veau = await product("Mignon de veau", "VL0450");
  bavette = await product("Bavette d'aloyau kg", null);
});
afterAll(async () => {
  await pool.end();
});

describe("tarif lu sur une photo", () => {
  it("reconnaît « VLO450 » pour VL0450, et un produit créé avec l'unité dans son nom", async () => {
    const { rows } = priceRowsFromText("VLO450 Filet mignon de veau kg 41,00\nBavette d'aloyau kg 18,75");
    const l = await previewPriceList(A.ctx, sup, rows, "unit");
    expect(l.map((x) => [x.item?.id, x.matchedBy])).toEqual([
      [veau, "ref"],
      [bavette, "name"],
    ]);
  });

  it("ne rapproche pas si la référence exacte est sur une autre ligne, ni pour un fichier Excel", async () => {
    const { rows } = priceRowsFromText("VLO450 Autre morceau kg 12,00\nVL0450 Filet mignon de veau kg 41,00");
    const l = await previewPriceList(A.ctx, sup, rows, "unit");
    expect(l.map((x) => x.item?.id ?? null)).toEqual([null, veau]);
    const excel = rows.slice(0, 1).map((r) => ({ ...r, scanned: undefined }));
    expect((await previewPriceList(A.ctx, sup, excel, "unit"))[0]!.item).toBeNull();
  });
});
