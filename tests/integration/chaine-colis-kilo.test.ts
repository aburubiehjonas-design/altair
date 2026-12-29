import { listAllOffers } from "@/lib/services/purchasing/supplier-offers-lecture";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct } from "@/lib/services/purchasing/products";
import { stockLevels } from "@/lib/services/purchasing/stocks-niveaux";
import { applyPriceList, previewPriceList } from "@/lib/services/purchasing/price-import";
import { createOrder, saveOrderDraft, sendOrder } from "@/lib/services/purchasing/orders";
import { getOrder, orderCatalog } from "@/lib/services/purchasing/orders-lecture";
import { receiveOrder } from "@/lib/services/purchasing/orders-reception";
import { createInventory, getInventory, saveInventoryCounts, validateInventory } from "@/lib/services/purchasing/stock";
import { getRecipe } from "@/lib/services/purchasing/recipes-lecture";
import { saveRecipe } from "@/lib/services/purchasing/recipes";
import { extractPriceRows, readTable } from "@/lib/imports/price-list";
import { priceRowsFromText } from "@/lib/imports/price-list-text";
import { makeTenant, resetTestDatabase } from "./helpers";
import { aLaDate } from "../aides/horloge";

aLaDate("2026-12-28T11:00:00Z");

/**
 * Audit ACHATS-003 (13/12/2026) : la chaîne entière, d'un seul tenant, sans flottant. Mercuriale au colis (carton de 5 kg
 * à 40 €) → prix au kilo (8 €) → commande en cartons (2 cartons = 10 kg = 80 € HT) → réception au kilo → inventaire au
 * kilo (7,5 kg = 60 €) et fiche technique en grammes (250 g = 2 €). Données fictives uniquement.
 */
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, sup: string, beurre: string, creme: string;
const csv = (s: string) => extractPriceRows(readTable("cartons.csv", new TextEncoder().encode(s))).rows;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Chaîne colis");
  const co = await createCompany(A.ctx, { legalName: "Chaîne SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Chaîne Paris" })).id;
  sup = (await createSupplier(A.ctx, { name: "Crèmerie Fictive" })).id;
  beurre = (
    await createProduct(A.ctx, {
      name: "Beurre doux",
      unit: "kg",
      category: "food",
      packLabel: "Carton",
      packSize: "5",
      defaultSupplierId: sup,
      supplierRef: "B05",
    })
  ).id;
  creme = (
    await createProduct(A.ctx, {
      name: "Crème liquide",
      unit: "L",
      category: "food",
      packLabel: "Pack",
      packSize: "6",
      defaultSupplierId: sup,
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

describe("Colis → unité → kilo, de bout en bout (ACHATS-003)", () => {
  let po: string;

  it("mercuriale au colis : prix ramené au kilo et au litre, offre gardée au prix du carton", async () => {
    const rows = csv("Réf;Désignation;Prix HT\nB05;Beurre doux;40,00\n;Crème liquide;10,20\n");
    const p = await previewPriceList(A.ctx, sup, rows, "pack");
    expect(p.map((l) => [l.item?.name, l.filePrice, l.newPrice, l.status])).toEqual([
      ["Beurre doux", "40", "8", "nouveau"],
      ["Crème liquide", "10.2", "1.7", "nouveau"],
    ]);
    const r = await applyPriceList(A.ctx, sup, {
      fileName: "cartons.csv",
      effectiveDate: "2026-11-02",
      basis: "pack",
      lines: p.map((l) => ({ itemId: l.item!.id, priceHt: l.newPrice!, offerPriceHt: l.filePrice, ref: l.ref })),
    });
    expect(r.applied).toBe(2);
  });

  it("mercuriale au colis : le contenu écrit dans le fichier passe avant celui de la fiche (C03-276)", async () => {
    const lait = await createProduct(A.ctx, { name: "Lait entier", unit: "L", category: "food" });
    const file = (s: string) => csv(`Réf;Désignation;Conditionnement;Prix HT\n${s}\n`);
    const see = async (s: string) => {
      const [l] = await previewPriceList(A.ctx, sup, file(s), "pack");
      return [l!.newPrice, l!.filePack ?? null, l!.status];
    };
    // Fiche au carton de 5 kg à 8 € le kilo : le fournisseur passe au carton de 10 kg.
    expect(await see("B05;Beurre doux;Carton 10 kg;82,00")).toEqual(["8.2", "10", "hausse"]);
    // Le dernier prix ne confirme que la fiche : « 2,5 kg » décrit autre chose que le colis.
    expect(await see("B05;Beurre doux;Plaque 2,5 kg;41,00")).toEqual(["8.2", null, "hausse"]);
    // Rien ne confirme : à vérifier, ligne décochée.
    expect(await see("B05;Beurre doux;Carton 10 kg;300,00")).toEqual(["30", "10", "unite_differente"]);
    // Aucune contenance écrite : celle de la fiche, comme avant.
    expect(await see("B05;Beurre doux;Carton;41,00")).toEqual(["8.2", null, "hausse"]);
    // Fiche sans colis : celui du fichier suffit, et l'offre le garde.
    expect(await see(";Lait entier;Carton 6x1L;6,60")).toEqual(["1.1", "6", "nouveau"]);
    await applyPriceList(A.ctx, sup, {
      fileName: "lait.csv",
      effectiveDate: "2026-11-02",
      basis: "pack",
      lines: [{ itemId: lait.id, priceHt: "1.1", offerPriceHt: "6.6", offerPackSize: "6", unit: "L", packSize: null }],
    });
    const offer = (await listAllOffers(A.ctx)).find((o) => o.offer.itemId === lait.id)!.offer;
    expect([offer.priceHt, offer.contentQuantity]).toEqual(["6.600000", "6.0000"]);
  });

  it("commande : prix au kilo proposé, quantité saisie en cartons convertie en kilos", async () => {
    po = (await createOrder(A.ctx, { establishmentId: est, supplierId: sup, expectedDate: "2026-11-05" })).id;
    const cat = await orderCatalog(A.ctx, po);
    expect(cat.find((c) => c.itemId === beurre)!.price).toMatchObject({ price: "8.000000", source: "offre" });
    expect(cat.find((c) => c.itemId === creme)!.price).toMatchObject({ price: "1.700000", source: "offre" });
    const d = await saveOrderDraft(A.ctx, po, {
      expectedDate: "2026-11-05",
      lines: [
        { itemId: beurre, amount: "2", unitPriceHt: "8" },
        { itemId: creme, amount: "1", unitPriceHt: "1,70" },
      ],
    });
    expect(d.linesHt.toFixed()).toBe("90.20"); // 10 kg × 8 + 6 L × 1,70
    const o = (await getOrder(A.ctx, po))!;
    const l = o.lines.find((x) => x.line.itemId === beurre)!.line;
    expect([l.packs, l.quantity, l.unitPriceHt]).toEqual(["2.0000", "10.0000", "8.000000"]);
    await sendOrder(A.ctx, po);
  });

  it("réception au kilo : prix au kilo", async () => {
    const o = (await getOrder(A.ctx, po))!;
    const total = await receiveOrder(A.ctx, po, {
      receivedDate: "2026-11-05",
      lines: o.lines.map((x) => ({
        lineId: x.line.id,
        receivedQuantity: x.line.quantity,
        receivedUnitPriceHt: x.line.unitPriceHt!,
      })),
    });
    expect(total.toFixed()).toBe("90.20");
    const lvl = (await stockLevels(A.ctx, est, { asOf: "2026-11-05" })).find((r) => r.item.id === beurre)!;
    expect([lvl.price!.price, lvl.price!.source]).toEqual(["8.000000", "reception"]); // sans inventaire de départ, pas de quantité théorique
  });

  it("inventaire au kilo et fiche technique en grammes : mêmes 8 € le kilo", async () => {
    const inv = (await createInventory(A.ctx, { establishmentId: est, countDate: "2026-11-30" })).id;
    await saveInventoryCounts(A.ctx, inv, [
      { itemId: beurre, quantity: "7,5" },
      { itemId: creme, quantity: "2" },
    ]);
    await validateInventory(A.ctx, inv);
    const v = (await getInventory(A.ctx, inv))!;
    expect(v.inv.totalValue).toBe("63.4000"); // 7,5 × 8 + 2 × 1,70
    expect(v.lines.find((x) => x.line.itemId === beurre)!.line.value).toBe("60.0000");
    const r = await saveRecipe(A.ctx, null, {
      name: "Beurre blanc",
      course: "preparation",
      portions: "1",
      lines: [{ itemId: beurre, quantity: "250", unit: "g" }],
    });
    expect((await getRecipe(A.ctx, r.id))!.cost.totalCost!.toFixed()).toBe("2.00");
  });

  it("mercuriale en photo : les mêmes lignes passent par le même aperçu", async () => {
    const text =
      "CRÈMERIE FICTIVE — Tarifs novembre\nRéf  Désignation  Cond.  Prix HT\nB05  Beurre doux  carton 5 kg  40,00 €\nCRE6 Crème liquide  pack 6 L  10,20\nTotal page 50,20\n";
    const rows = priceRowsFromText(text).rows;
    expect(rows.map((r) => [r.ref, r.name, r.price])).toEqual([
      ["B05", "Beurre doux carton", "40.00"],
      ["CRE6", "Crème liquide pack", "10.20"],
    ]);
    const p = await previewPriceList(A.ctx, sup, rows, "pack");
    expect(p.map((l) => [l.item?.name ?? null, l.newPrice])).toEqual([
      ["Beurre doux", "8"],
      [null, "10.20"],
    ]);
  });

  it("C19-240 : fichier sans unité, la contenance du nom donne le prix au kilo ; « Prix au kg » n'est pas divisé", async () => {
    const [connu, nouveau, portion] = await previewPriceList(
      A.ctx,
      sup,
      csv(
        "Réf;Désignation;Prix HT\nB05;Beurre doux 5kg;41,00\n;Tomates grappe 5 kg;12,50\n;Pavé de saumon 150g;24,90\n",
      ),
      "unit",
    );
    expect([connu!.item?.name, connu!.newPrice, connu!.status]).toEqual(["Beurre doux", "8.2", "hausse"]);
    expect(nouveau!.proposal).toMatchObject({ unit: "kg", priceHt: "2.5" });
    expect(portion!.proposal).toMatchObject({ unit: "kg", priceHt: "24.9" });
    const [auKilo] = await previewPriceList(
      A.ctx,
      sup,
      csv("Réf;Désignation;Unité;Prix au kg\nB05;Beurre doux;Carton 5 kg;8,10\n"),
      "unit",
    );
    expect(auKilo).toMatchObject({ newPrice: "8.1", status: "hausse" });
  });
});
