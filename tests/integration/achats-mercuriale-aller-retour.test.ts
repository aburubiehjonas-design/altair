import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { D } from "@/lib/finance";
import { PriceListError, extractPriceRows, readTable } from "@/lib/imports/price-list";
import { buildMercurialeExport, type ExportOfferRow } from "@/lib/purchasing/mercuriale-export";
import { priceInItemUnit } from "@/lib/purchasing/file-unit";
import { xlsxDoc } from "@/lib/reports/xlsx";
import { applyPriceList, previewPriceList } from "@/lib/services/purchasing/price-import";
import { createProduct } from "@/lib/services/purchasing/products";
import { PURCHASE_UNITS } from "@/lib/services/purchasing/purchases-commun";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { listAllOffers, offerPricesFor } from "@/lib/services/purchasing/supplier-offers-lecture";
import { saveOffer } from "@/lib/services/purchasing/supplier-offers";
import { csvTable } from "@/lib/web/csv";
import { makeTenant, resetTestDatabase } from "./helpers";

type Tenant = Awaited<ReturnType<typeof makeTenant>>;
let A: Tenant, B: Tenant, supA: string, supB: string;
const today = "2026-12-20";
const place = { today, establishment: "Exemple" };
/** Fichier exporté puis relu, comme le ferait un restaurateur. */
const reread = async (offers: readonly ExportOfferRow[], format: "csv" | "xlsx", supplierId?: string) => {
  const t = buildMercurialeExport(
    offers,
    { scope: supplierId ? "fournisseur" : "tout", supplierId, detail: "references" },
    place,
  )!;
  if (format === "xlsx")
    return extractPriceRows(readTable("m.xlsx", await xlsxDoc("Mercuriale", t.head, t.rows, { moneyColumns: t.money })))
      .rows;
  const csv = csvTable(t.head, t.rows);
  return extractPriceRows(readTable("m.csv", typeof csv === "string" ? new TextEncoder().encode(csv) : csv)).rows;
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Aller");
  B = await makeTenant("Retour");
  supA = (await createSupplier(A.ctx, { name: "Grossiste Exemple" })).id;
  supB = (await createSupplier(B.ctx, { name: "Grossiste Exemple" })).id;
  for (const [name, unit, vatRate, ref, priceHt, contentQuantity] of [
    ["Beurre doux", "kg", "0.055", "B1", "8.50", "1"],
    ["Crème liquide", "L", "0.055", "C6", "19.20", "6"],
    ["Vin de table", "L", "0.2", "V5", "17.50", "5"],
  ] as const) {
    const p = await createProduct(A.ctx, { name, unit, category: "food", vatRate });
    await saveOffer(A.ctx, {
      itemId: p.id,
      supplierId: supA,
      supplierRef: ref,
      priceHt,
      contentQuantity,
      contentUnit: unit,
      priceDate: "2026-12-01",
    });
  }
});
afterAll(async () => {
  await pool.end();
});

describe("Mercuriale exportée puis réimportée (C03-274, C03-275)", () => {
  it.each(["csv", "xlsx"] as const)("garde le prix à l'unité et la TVA dans un autre compte (%s)", async (format) => {
    const rows = await reread(await listAllOffers(A.ctx), format, supA);
    const seen = await previewPriceList(B.ctx, supB, rows, "unit");
    expect(
      seen.map((l) => [l.ref, l.proposal?.name, l.proposal?.unit, l.proposal?.priceHt, l.vat?.rate]).sort(),
    ).toEqual([
      ["B1", "Beurre doux", "kg", "8.5", "0.0550"],
      ["C6", "Crème liquide", "L", "3.2", "0.0550"],
      ["V5", "Vin de table", "L", "3.5", "0.2000"],
    ]);
  });

  it("laisse le même compte inchangé, carton compris", async () => {
    const before = await listAllOffers(A.ctx);
    const seen = await previewPriceList(A.ctx, supA, await reread(before, "csv", supA), "unit");
    await applyPriceList(A.ctx, supA, {
      fileName: "m.csv",
      effectiveDate: today,
      lines: seen.map((l) => ({ itemId: l.item!.id, priceHt: l.newPrice!, ref: l.ref })),
    });
    const flat = (l: typeof before) => l.map((r) => [r.itemName, r.offer.priceHt, r.offer.contentQuantity, r.vatRate]);
    expect(flat(await listAllOffers(A.ctx))).toEqual(flat(before));
  });

  it("met à jour le prix du carton sans perdre son contenu", async () => {
    const [, creme] = await listAllOffers(A.ctx);
    await applyPriceList(A.ctx, supA, {
      fileName: "hausse.csv",
      effectiveDate: today,
      lines: [{ itemId: creme!.offer.itemId, priceHt: "3.333333", ref: "C6" }],
    });
    const after = (await listAllOffers(A.ctx)).find((r) => r.offer.id === creme!.offer.id)!;
    expect([after.offer.priceHt, after.offer.contentQuantity]).toEqual(["20.000000", "6.0000"]);
  });

  it("refuse un export de plusieurs fournisseurs au lieu de tout donner au même", async () => {
    const [first] = await listAllOffers(A.ctx);
    const other = { ...first!, supplierName: "Autre Exemple" };
    await expect(reread([first!, other], "csv")).rejects.toThrow(PriceListError);
  });

  it("relit chaque unité d'achat avec son contenu", async () => {
    const [first] = await listAllOffers(A.ctx);
    for (const unit of PURCHASE_UNITS) {
      const row = {
        ...first!,
        itemName: "Article",
        offer: {
          ...first!.offer,
          supplierId: supA,
          label: null,
          priceHt: "24.000000",
          contentQuantity: "2.5000",
          contentUnit: unit,
        },
        normalized: new D(1),
      };
      const [read] = await reread([row], "xlsx", supA);
      const got = priceInItemUnit(read!.price!, read!.unit, { name: "Article", unit }, null);
      // « heure » et « forfait » ne sont pas des unités de tarif : le prix est à vérifier, jamais repris en silence.
      if (["heure", "forfait"].includes(unit)) expect([unit, got.doubt]).toEqual([unit, true]);
      else expect([unit, got.price]).toEqual([unit, "9.6"]);
    }
  });

  it("le colis du fournisseur suit sa mercuriale, son nom reste (CMD-319)", async () => {
    const p = await createProduct(A.ctx, { name: "Limonade test", unit: "bouteille", category: "beverage" });
    await saveOffer(A.ctx, {
      itemId: p.id,
      supplierId: supA,
      supplierRef: "L6",
      priceHt: "1",
      contentQuantity: "1",
      contentUnit: "bouteille",
      priceMode: "unite",
      packCount: "6",
      packLabel: "Caisse de 6",
      priceDate: "2026-12-01",
    });
    const pack = async () => {
      const o = (await offerPricesFor(A.ctx, supA, [{ id: p.id, unit: "bouteille", supplierRef: "L6" }])).get(p.id)!;
      return [o.price, o.packSize, o.packLabel];
    };
    const apply = (line: object, basis: "unit" | "pack", effectiveDate = today) =>
      applyPriceList(A.ctx, supA, {
        fileName: "l.csv",
        effectiveDate,
        basis,
        lines: [{ itemId: p.id, priceHt: "1.1", ref: "L6", ...line }],
      });
    await apply({}, "unit");
    expect(await pack()).toEqual(["1.100000", "6.0000", "Caisse de 6"]);
    await apply({ offerPriceHt: "13.2", offerPackSize: "12", offerPackLabel: "Caisse de 12" }, "pack");
    expect(await pack()).toEqual(["1.100000", "12.0000", "Caisse de 12"]);
    // Même colis, nom absent du fichier : le nom connu reste. Une mercuriale plus ancienne ne change rien.
    await apply({ offerPriceHt: "13.2", offerPackSize: "12" }, "pack");
    await apply({ offerPriceHt: "6", offerPackSize: "6", priceHt: "1" }, "pack", "2026-11-01");
    expect(await pack()).toEqual(["1.100000", "12.0000", "Caisse de 12"]);
  });

  it("fournisseur archivé : sa fiche exporte encore ses prix, la page Mercuriales ne les montre plus", async () => {
    const avant = (await listAllOffers(A.ctx)).filter((r) => r.offer.supplierId === supA).length;
    expect(avant).toBeGreaterThan(0);
    await pool.query("UPDATE suppliers SET archived_at = now() WHERE id = $1", [supA]);
    const demande = { scope: "fournisseur", detail: "references", supplierId: supA, family: null } as const;
    expect((await listAllOffers(A.ctx)).filter((r) => r.offer.supplierId === supA)).toEqual([]);
    const fiche = buildMercurialeExport(await listAllOffers(A.ctx, undefined, supA), demande, place);
    expect(fiche?.rows.length).toBe(avant);
    // Un autre compte n'obtient rien.
    expect(await listAllOffers(B.ctx, undefined, supA)).toEqual([]);
    await pool.query("UPDATE suppliers SET archived_at = NULL WHERE id = $1", [supA]);
  });
});
