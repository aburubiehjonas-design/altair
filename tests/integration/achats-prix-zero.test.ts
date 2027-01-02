/**
 * « 0,00 » dans une mercuriale veut dire « pas de prix » (rupture, nous consulter), jamais « gratuit » (audit 360°, C03-288) ;
 * un produit commandé et reçu sans prix ne baisse pas la valeur du stock au coût moyen ou en FIFO (C03-289).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { extractText, getDocumentProxy } from "../aides/texte-pdf";
import { globalSearch } from "@/lib/services/core/search";
import { orderEmailText, orderPdf } from "@/lib/services/purchasing/orders-envoi";
import { orderingCatalog } from "@/lib/services/purchasing/order-catalog";
import { purchaseDashboard } from "@/lib/services/purchasing/purchase-dashboard";
import { db, pool, schema } from "@/lib/db/pool";
import { extractPriceRows, readTable } from "@/lib/imports/price-list";
import { readCatalogueFiles } from "@/lib/imports/supplier-file";
import { suggestionsFromOrder } from "@/lib/services/finance/credit-requests-propositions";
import { supplierRatings } from "@/lib/services/purchasing/supplier-rating";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createOrder, saveOrderDraft, sendOrder } from "@/lib/services/purchasing/orders";
import { getOrder } from "@/lib/services/purchasing/orders-lecture";
import { receiveOrder } from "@/lib/services/purchasing/orders-reception";
import { applyPriceList, previewPriceList } from "@/lib/services/purchasing/price-import";
import { createProduct, getProduct, updateProduct } from "@/lib/services/purchasing/products";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { consumptionBetween } from "@/lib/services/purchasing/stock-consommation";
import { createInventory, getInventory, saveInventoryCounts, validateInventory } from "@/lib/services/purchasing/stock";
import { lastPricesUnchecked } from "@/lib/services/purchasing/stock-prix";
import { parisToday } from "@/lib/services/purchasing/stock-commun";
import { importCatalogue } from "@/lib/services/purchasing/supplier-import";
import { saveOffer } from "@/lib/services/purchasing/supplier-offers";
import { stockLotsUnchecked } from "@/lib/services/purchasing/valuation";
import { Money, addDays } from "@/lib/finance";
import { listAmount } from "@/lib/purchasing/unpriced-note";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, sup: string, beurre: string;
const today = parisToday();
const prixBeurre = async () => (await lastPricesUnchecked(A.ctx, [est], null, [beurre])).get(beurre)?.price;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Zéro");
  const co = await createCompany(A.ctx, { legalName: "Zéro SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Cuisine" })).id;
  sup = (await createSupplier(A.ctx, { name: "Crémier" })).id;
  beurre = (
    await createProduct(A.ctx, {
      name: "Beurre doux",
      unit: "kg",
      category: "food",
      defaultSupplierId: sup,
      catalogPriceHt: "8",
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

describe("prix à 0 €", () => {
  it("mercuriale : la ligne à 0,00 est signalée sans prix et ne remplace rien", async () => {
    const { rows } = extractPriceRows(
      readTable("t.csv", new TextEncoder().encode("Désignation;Prix HT\nBeurre doux;0,00\n")),
    );
    const [l] = await previewPriceList(A.ctx, sup, rows, "unit");
    expect([l!.status, l!.newPrice, l!.oldPrice]).toEqual(["prix_illisible", null, "8.000000"]);
    await expect(
      applyPriceList(A.ctx, sup, {
        fileName: "t.csv",
        effectiveDate: today,
        lines: [{ itemId: beurre, priceHt: "0.00" }],
      }),
    ).rejects.toThrow(/0 €/);
    expect(await prixBeurre()).toBe("8.000000");
  });

  it("catalogue fournisseurs : le produit est créé sans prix, un prix connu reste", async () => {
    const csv = [
      "Produit;Prix HT;Fournisseur;Famille;Conditionnement",
      "Beurre doux;0,00;Crémier;Crèmerie;Colis · 1 kg",
      "Crème épaisse;0,00;Crémier;Crèmerie;Colis · 1 kg",
    ].join("\n");
    const file = readCatalogueFiles([{ name: "produits.csv", bytes: new TextEncoder().encode(csv) }]);
    expect(file.articles).toHaveLength(2);
    const r = await importCatalogue(A.ctx, file, { effectiveDate: today, fileName: "produits.csv" });
    expect([r.productsCreated, r.offers]).toEqual([1, 0]);
    expect(await prixBeurre()).toBe("8.000000");
  });

  it("fiche produit : « 0 » vaut un champ vide ; une offre à 0 € est refusée", async () => {
    const id = (await createProduct(A.ctx, { name: "Sel", unit: "kg", category: "food", catalogPriceHt: "0" })).id;
    expect((await getProduct(A.ctx, id))!.item.catalogPriceHt).toBeNull();
    await expect(
      saveOffer(A.ctx, {
        itemId: id,
        supplierId: sup,
        priceHt: "0",
        contentQuantity: "1",
        contentUnit: "kg",
        priceDate: today,
      } as Parameters<typeof saveOffer>[1]),
    ).rejects.toThrow(/supérieur à 0/);
    // Une fiche déjà enregistrée à 0 € avant cette règle : prix manquant, pas gratuit.
    await db
      .update(schema.purchaseItems)
      .set({ catalogPriceHt: "0", catalogPriceDate: today })
      .where(eq(schema.purchaseItems.id, id));
    expect((await lastPricesUnchecked(A.ctx, [est], null, [id])).has(id)).toBe(false);
    await updateProduct(A.ctx, id, { name: "Sel", unit: "kg", category: "food", catalogPriceHt: "0" });
    expect((await getProduct(A.ctx, id))!.item.catalogPriceHt).toBeNull();
  });

  it("reçu sans prix : le dernier prix s'applique ; offert sur la livraison ou la facture : 0 €", async () => {
    const recu = async (commande: string) => {
      const o = (await createOrder(A.ctx, { establishmentId: est, supplierId: sup, expectedDate: today })).id;
      await saveOrderDraft(A.ctx, o, {
        expectedDate: today,
        lines: [{ itemId: beurre, amount: "5", unitPriceHt: commande }],
      });
      await sendOrder(A.ctx, o);
      const lineId = (await getOrder(A.ctx, o))!.lines[0]!.line.id;
      await receiveOrder(A.ctx, o, {
        receivedDate: today,
        lines: [{ lineId, receivedQuantity: "5", receivedUnitPriceHt: "0" }],
      });
    };
    await recu("0");
    await recu("8");
    await createInvoice(A.ctx, {
      establishmentId: est,
      supplierId: sup,
      invoiceNumber: "F1",
      invoiceDate: today,
      lines: [
        {
          unit: "kg",
          label: "Beurre doux",
          category: "food",
          quantity: "2",
          unitPriceHt: "0",
          vatRate: "5.5",
        },
      ],
    });
    const lots = (await stockLotsUnchecked(A.ctx, est, null, today, [beurre])).get(beurre)!;
    expect(lots.map((l) => (l.unitPrice === null ? "inconnu" : String(Number(l.unitPrice)))).sort()).toEqual([
      "0",
      "0",
      "inconnu",
    ]);
  });

  it("commandé sans prix puis livré à 8 € : aucune demande d'avoir, la note du fournisseur reste entière", async () => {
    const frs = (await createSupplier(A.ctx, { name: "Fromager" })).id;
    const o = (await createOrder(A.ctx, { establishmentId: est, supplierId: frs, expectedDate: today })).id;
    await saveOrderDraft(A.ctx, o, {
      expectedDate: today,
      lines: [{ itemId: beurre, amount: "5", unitPriceHt: "0" }],
    });
    await sendOrder(A.ctx, o);
    const lineId = (await getOrder(A.ctx, o))!.lines[0]!.line.id;
    await receiveOrder(A.ctx, o, {
      receivedDate: today,
      lines: [{ lineId, receivedQuantity: "5", receivedUnitPriceHt: "8" }],
    });
    expect((await suggestionsFromOrder(A.ctx, o))!.suggestions).toEqual([]);
    const note = (await supplierRatings(A.ctx, [est], today, { supplierIds: [frs] })).get(frs)!;
    expect([note.criteria.conformity.good, note.criteria.conformity.total]).toEqual([1, 1]);
  });

  it("bon de commande sans aucun prix : le total est à confirmer, jamais 0,00 € (C03-351)", async () => {
    const frs = (await createSupplier(A.ctx, { name: "Maraîcher" })).id;
    const ail = (await createProduct(A.ctx, { name: "Ail rose", unit: "kg", category: "food" })).id;
    const o = (await createOrder(A.ctx, { establishmentId: est, supplierId: frs, expectedDate: today })).id;
    await saveOrderDraft(A.ctx, o, {
      expectedDate: today,
      lines: [{ itemId: ail, amount: "2", unitPriceHt: "0" }],
    });
    await sendOrder(A.ctx, o);
    const { text } = await extractText(await getDocumentProxy((await orderPdf(A.ctx, o, "Zéro"))!.bytes), {
      mergePages: true,
    });
    expect(text).toContain("TOTAL HT");
    expect(text).not.toContain("0,00 €");
    expect(text).not.toContain("TOTAL TTC");
    const mail = orderEmailText((await getOrder(A.ctx, o))!, "Zéro").body;
    expect(mail).toContain("Montant : à confirmer.");
    expect(mail).not.toContain("0,00");
  });

  it("listes : un montant nul faute de prix se lit « à confirmer », un vrai montant garde sa note", () => {
    expect(listAmount(Money.of("0"), 2)).toEqual({ amount: "À confirmer", unpriced: "" });
    expect(listAmount(Money.of("0"), 0).amount).toMatch(/^0,00/);
    expect(listAmount(Money.of("40"), 1).unpriced).toBe("hors 1 prix à confirmer");
  });

  it("bon de commande : « à confirmer » au lieu de 0,00 €, et le total dit ce qu'il ne compte pas (C03-291)", async () => {
    const frs = (await createSupplier(A.ctx, { name: "Caviste" })).id;
    const creme = (await createProduct(A.ctx, { name: "Crème crue", unit: "kg", category: "food" })).id;
    const o = (await createOrder(A.ctx, { establishmentId: est, supplierId: frs, expectedDate: today })).id;
    await saveOrderDraft(A.ctx, o, {
      expectedDate: today,
      lines: [
        { itemId: beurre, amount: "5", unitPriceHt: "8" },
        { itemId: creme, amount: "2", unitPriceHt: "0" },
      ],
    });
    await sendOrder(A.ctx, o);
    const vu = (await getOrder(A.ctx, o))!;
    const pdf = await extractText(await getDocumentProxy((await orderPdf(A.ctx, o, "Zéro"))!.bytes), {
      mergePages: true,
    });
    expect(pdf.text).toContain("à confirmer");
    expect(pdf.text).toContain("hors 1 produit au prix à confirmer");
    expect(pdf.text).not.toMatch(/(^|\s)0,00 €/);
    expect(orderEmailText(vu, "Zéro").body).toContain("40,00 € HT (hors 1 produit au prix à confirmer).");
    // Livré : 4 kg de beurre sur 5, la crème toujours sans prix.
    const ligne = (id: string) => vu.lines.find((l) => l.line.itemId === id)!.line.id;
    await receiveOrder(A.ctx, o, {
      receivedDate: today,
      lines: [
        { lineId: ligne(beurre), receivedQuantity: "4", receivedUnitPriceHt: "8" },
        { lineId: ligne(creme), receivedQuantity: "2", receivedUnitPriceHt: "0" },
      ],
    });
    const mois = (await purchaseDashboard(A.ctx, [est], today)).month;
    expect(mois.warnings.join(" ")).toMatch(/2 produits reçus sans prix : le total ne les compte pas/);
    // La recherche montre le montant livré, comme la liste des commandes (C03-292).
    const trouve = (await globalSearch(A.ctx, vu.order.number!, today)).groups.flatMap((g) => g.items);
    expect(trouve.find((x) => x.id === o)!.detail).toContain("32,00");
  });

  it("Commander : un produit sans aucun prix est annoncé à part, jamais un produit masqué exprès (C03-294)", async () => {
    const sansPrix = (
      await createProduct(A.ctx, { name: "Truffe noire", unit: "kg", category: "food", defaultSupplierId: sup })
    ).id;
    const cat = await orderingCatalog(A.ctx, est);
    expect(cat.unpriced).toContainEqual({ itemId: sansPrix, name: "Truffe noire" });
    expect(cat.items.map((i) => i.itemId)).not.toContain(sansPrix);
    expect(cat.unpriced.map((u) => u.itemId)).not.toContain(beurre);
  });

  it("inventaire : un produit sans prix compté à 0 vaut 0 € et n'empêche pas de valider (C03-297)", async () => {
    const morille = (await createProduct(A.ctx, { name: "Morille", unit: "kg", category: "food" })).id;
    const inv = (await createInventory(A.ctx, { establishmentId: est, countDate: today })).id;
    await saveInventoryCounts(A.ctx, inv, [
      { itemId: beurre, quantity: "1" },
      { itemId: morille, quantity: "2" },
    ]);
    await expect(validateInventory(A.ctx, inv)).rejects.toThrow(/Prix d'achat inconnu à cette date pour : Morille/);
    await saveInventoryCounts(A.ctx, inv, [{ itemId: morille, quantity: "0" }], undefined, { merge: true });
    await validateInventory(A.ctx, inv);
    const line = (await getInventory(A.ctx, inv))!.lines.find((l) => l.line.itemId === morille)!.line;
    expect([line.quantity, line.unitCost, line.value]).toEqual(["0.0000", null, "0.0000"]);

    // Consommation entre deux inventaires : la crème livrée sans prix ni facture est nommée, jamais comptée 0 € sans le dire (C03-357).
    const avant = (await createInventory(A.ctx, { establishmentId: est, countDate: addDays(today, -1) })).id;
    await saveInventoryCounts(A.ctx, avant, [{ itemId: morille, quantity: "0" }]);
    await validateInventory(A.ctx, avant);
    expect((await consumptionBetween(A.ctx, avant, inv)).unpricedDeliveries).toContain("Crème crue");
  });
});
