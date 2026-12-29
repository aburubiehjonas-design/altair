import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { cancelInvoice, createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createInventory, listItems, saveInventoryCounts, validateInventory } from "@/lib/services/purchasing/stock";
import { lastPricesUnchecked } from "@/lib/services/purchasing/stock-prix";
import { getRecipe } from "@/lib/services/purchasing/recipes-lecture";
import { saveRecipe } from "@/lib/services/purchasing/recipes";
import { createOrder, saveOrderDraft } from "@/lib/services/purchasing/orders";
import { cancelLoss, listLosses, recordLoss } from "@/lib/services/purchasing/stocks-pertes";
import {
  createProduct,
  getProduct,
  productVocabulary,
  setProductArchived,
  setProductFamily,
  updateProduct,
} from "@/lib/services/purchasing/products";
import { productMovements } from "@/lib/services/purchasing/stocks-mouvements";
import { saveStockSettings, stockLevels } from "@/lib/services/purchasing/stocks-niveaux";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, est2: string, sup: string, farine: string, creme: string;
const line = (label: string, price: string, extra: Record<string, unknown> = {}) => ({
  label,
  category: "food" as const,
  quantity: "10",
  unit: "kg" as const,
  unitPriceHt: price,
  vatRate: "5,5",
  trackPrice: true,
  ...extra,
});
const row = async (ctx: AccessContext, e: string, id: string, asOf?: string) =>
  (await stockLevels(ctx, e, { asOf })).find((r) => r.item.id === id)!;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Produit");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Produit SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Produit Paris" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Produit Lyon" })).id;
  sup = (await createSupplier(A.ctx, { name: "Minoterie" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("Fiche produit", () => {
  it("crée un produit sans facture, avec prix catalogue utilisé à défaut de facture", async () => {
    const p = await createProduct(A.ctx, {
      name: "Farine T55",
      unit: "kg",
      category: "food",
      family: "Épicerie",
      storageZone: "Réserve sèche",
      packLabel: "Sac",
      packSize: "25",
      defaultSupplierId: sup,
      supplierRef: "F55",
      catalogPriceHt: "0,95",
    });
    farine = p.id;
    expect(p.packSize).toBe("25.0000");
    expect(p.catalogPriceDate).not.toBeNull();
    creme = (await createProduct(A.ctx, { name: "Crème 35 %", unit: "L", category: "food" })).id;
    await expect(createProduct(A.ctx, { name: "farine t55", unit: "kg", category: "food" })).rejects.toThrow(
      /déjà ce nom/,
    );
    await expect(createProduct(A.ctx, { name: "X", unit: "kg", category: "food" })).rejects.toThrow();
    await expect(createProduct(A.ctx, { name: "Sucre", unit: "kg", category: "food", packSize: "0" })).rejects.toThrow(
      /conditionnement/,
    );
    expect(await productVocabulary(A.ctx)).toEqual({ families: ["Épicerie"], zones: ["Réserve sèche"] });
    const r = await saveRecipe(A.ctx, null, {
      name: "Pâte",
      course: "preparation",
      portions: "1",
      lines: [{ itemId: farine, quantity: "500", unit: "g" }],
    });
    const got = (await getRecipe(A.ctx, r.id))!;
    expect(got.cost.totalCost!.round().toFixed()).toBe("0.48"); // 0,5 × 0,95
    expect(got.lines[0]!.price!.source).toBe("catalogue");
  });

  it("unité jamais figée (porteur 14/12) même produit utilisé, isole les organisations", async () => {
    await updateProduct(A.ctx, creme, { name: "Crème 35 %", unit: "cl", category: "food" }); // pas encore utilisé
    await updateProduct(A.ctx, creme, { name: "Crème liquide 35 %", unit: "L", category: "food" });
    // Produit déjà utilisé : l'unité change quand même (même nombre), puis revient.
    expect((await updateProduct(A.ctx, farine, { name: "Farine T55", unit: "g", category: "food" })).unit).toBe("g");
    expect((await updateProduct(A.ctx, farine, { name: "Farine T55", unit: "kg", category: "food" })).unit).toBe("kg");
    expect((await getProduct(A.ctx, farine))?.used).toBe(true);
    expect(await getProduct(B.ctx, farine)).toBeNull();
    await expect(updateProduct(B.ctx, farine, { name: "Vol", unit: "kg", category: "food" })).rejects.toThrow(
      /introuvable/,
    );
    await expect(
      createProduct(B.ctx, { name: "Pirate", unit: "kg", category: "food", defaultSupplierId: sup }),
    ).rejects.toThrow(/Fournisseur introuvable/);
    const viewer: AccessContext = { ...A.ctx, role: "viewer" };
    await expect(createProduct(viewer, { name: "Non", unit: "kg", category: "food" })).rejects.toThrow(
      PermissionDeniedError,
    );
  });
});

describe("Stock en continu", () => {
  it("donnée manquante sans inventaire, puis inventaire + achats − pertes, seuils et quantité à commander", async () => {
    expect((await row(A.ctx, est, farine)).quantity).toBeNull();
    expect((await row(A.ctx, est, farine)).status).toBe("inconnu");
    await createInvoice(A.ctx, {
      establishmentId: est,
      supplierId: sup,
      invoiceNumber: "M0",
      invoiceDate: "2026-11-01",
      lines: [line("Farine T55", "1.00", { quantity: "50" })],
    }); // avant inventaire : ignoré
    const inv = (await createInventory(A.ctx, { establishmentId: est, countDate: "2026-11-02" })).id;
    await saveInventoryCounts(A.ctx, inv, [{ itemId: farine, quantity: "20" }]);
    await validateInventory(A.ctx, inv);
    await createInvoice(A.ctx, {
      establishmentId: est,
      supplierId: sup,
      invoiceNumber: "M1",
      invoiceDate: "2026-11-05",
      lines: [line("Farine T55", "1.10", { quantity: "25" })],
    });
    await createInvoice(A.ctx, {
      establishmentId: est,
      supplierId: sup,
      kind: "credit_note",
      invoiceNumber: "AV1",
      invoiceDate: "2026-11-06",
      lines: [line("Farine T55", "1.10", { quantity: "5" })],
    });
    const cancelled = await createInvoice(A.ctx, {
      establishmentId: est,
      supplierId: sup,
      invoiceNumber: "M2",
      invoiceDate: "2026-11-07",
      lines: [line("Farine T55", "1.10", { quantity: "100" })],
    });
    await cancelInvoice(A.ctx, { id: cancelled.id, reason: "erreur" });
    await createInvoice(A.ctx, {
      establishmentId: est2,
      supplierId: sup,
      invoiceNumber: "L1",
      invoiceDate: "2026-11-07",
      lines: [line("Farine T55", "1.10", { quantity: "100" })],
    });
    const loss = await recordLoss(A.ctx, {
      establishmentId: est,
      itemId: farine,
      lossDate: "2026-11-08",
      quantity: "1500",
      unit: "g",
      reason: "casse",
      comment: "Sac percé",
    });
    expect([loss.quantity, loss.value]).toEqual(["1.5000", "1.6500"]); // au dernier prix facture 1,10
    expect(loss.beyondStock).toBeNull();
    await saveStockSettings(A.ctx, est, [
      { itemId: farine, minStock: "40", targetStock: "60" },
      { itemId: creme, minStock: "", targetStock: "" },
    ]);
    const r = await row(A.ctx, est, farine, "2026-11-30");
    expect(r.quantity!.toString()).toBe("38.5"); // 20 + 25 − 5 − 1,5
    expect(r.status).toBe("sous_minimum");
    expect(r.toOrder!.toString()).toBe("21.5");
    expect(r.value!.toFixed()).toBe("42.35"); // 38,5 × 1,10
    expect(r.price!.source).toBe("facture");
    expect(r.lastMovement).toBe("2026-11-08");
    expect((await row(A.ctx, est, creme, "2026-11-30")).quantity).toBeNull(); // vide = non compté, pas 0 (C03-002)
    expect((await row(A.ctx, est, creme, "2026-11-30")).status).toBe("inconnu");
    expect((await row(A.ctx, est, farine, "2026-11-05")).quantity!.toString()).toBe("45"); // à une date passée
    await expect(saveStockSettings(A.ctx, est, [{ itemId: farine, minStock: "10", targetStock: "5" }])).rejects.toThrow(
      /cible/,
    );
    // v0.84 : seuil de surstock facultatif ; absent (undefined) = inchangé, vide = retiré.
    await saveStockSettings(A.ctx, est, [{ itemId: farine, minStock: "40", targetStock: "60", overstockDays: "30" }]);
    await saveStockSettings(A.ctx, est, [{ itemId: farine, minStock: "40", targetStock: "60" }]);
    expect((await row(A.ctx, est, farine, "2026-11-30")).overstockDays).toBe(30);
    await saveStockSettings(A.ctx, est, [{ itemId: farine, minStock: "40", targetStock: "60", overstockDays: "" }]);
    expect((await row(A.ctx, est, farine, "2026-11-30")).overstockDays).toBeNull();
    expect((await row(A.ctx, est, farine, "2026-11-30")).theoretical).toBeNull(); // stock théorique : opt-in
    const moves = await productMovements(A.ctx, farine, [est]);
    expect(moves.map((m) => m.kind)).toEqual(["perte", "achat", "avoir", "achat", "inventaire", "achat"]);
    expect(moves[1]!.cancelled).toBe(true);

    await cancelLoss(A.ctx, loss.id, "doublon");
    expect((await row(A.ctx, est, farine, "2026-11-30")).quantity!.toString()).toBe("40");
    await expect(cancelLoss(A.ctx, loss.id, "encore")).rejects.toThrow(/déjà annulée/);
    await expect(
      db.update(schema.stockLosses).set({ quantity: "9" }).where(eq(schema.stockLosses.id, loss.id)),
    ).rejects.toThrow();
    await expect(db.delete(schema.stockLosses).where(eq(schema.stockLosses.id, loss.id))).rejects.toThrow();
  });

  it("pertes : contrôles, synthèse par motif, périmètre et permissions", async () => {
    await expect(
      recordLoss(A.ctx, {
        establishmentId: est,
        itemId: farine,
        lossDate: "2026-11-10",
        quantity: "1",
        unit: "L",
        reason: "casse",
      }),
    ).rejects.toThrow(/impossible/);
    await expect(
      recordLoss(A.ctx, {
        establishmentId: est,
        itemId: farine,
        lossDate: "2099-01-01",
        quantity: "1",
        unit: "kg",
        reason: "casse",
      }),
    ).rejects.toThrow(/futur/);
    await expect(
      recordLoss(A.ctx, {
        establishmentId: est,
        itemId: farine,
        lossDate: "2026-11-10",
        quantity: "0",
        unit: "kg",
        reason: "casse",
      }),
    ).rejects.toThrow();
    await recordLoss(A.ctx, {
      establishmentId: est,
      itemId: farine,
      lossDate: "2026-11-10",
      quantity: "2",
      unit: "kg",
      reason: "peremption",
    });
    await recordLoss(A.ctx, {
      establishmentId: est,
      itemId: creme,
      lossDate: "2026-11-10",
      quantity: "50",
      unit: "cl",
      reason: "peremption",
    }); // sans prix
    const l = await listLosses(A.ctx, [est], { from: "2026-11-01", to: "2026-11-30" });
    expect(l.total.toFixed()).toBe("2.20");
    expect(l.unvalued).toBe(1);
    expect(l.byReason.map((r) => [r.reason, r.count])).toEqual([["peremption", 2]]);
    const restricted: AccessContext = { ...A.ctx, role: "manager", establishmentIds: [est2] };
    await expect(stockLevels(restricted, est)).rejects.toThrow();
    await expect(
      recordLoss(restricted, {
        establishmentId: est,
        itemId: farine,
        lossDate: "2026-11-10",
        quantity: "1",
        unit: "kg",
        reason: "casse",
      }),
    ).rejects.toThrow();
    await expect(
      recordLoss(B.ctx, {
        establishmentId: est,
        itemId: farine,
        lossDate: "2026-11-10",
        quantity: "1",
        unit: "kg",
        reason: "casse",
      }),
    ).rejects.toThrow();
    await setProductArchived(A.ctx, creme, true);
    expect((await stockLevels(A.ctx, est)).map((r) => r.item.id)).not.toContain(creme);
  });
});

describe("Unité jamais figée et prix catalogue datés", () => {
  it("change l'unité d'un produit commandé, doté de seuils ou d'un historique de prix, sans toucher aux nombres", async () => {
    const commande = (await createProduct(A.ctx, { name: "Beurre commandé", unit: "kg", category: "food" })).id;
    const po = (await createOrder(A.ctx, { establishmentId: est, supplierId: sup, expectedDate: "2026-11-20" })).id;
    await saveOrderDraft(A.ctx, po, {
      expectedDate: "2026-11-20",
      lines: [{ itemId: commande, amount: "5", unitPriceHt: "8.00" }],
    });
    expect((await updateProduct(A.ctx, commande, { name: "Beurre commandé", unit: "g", category: "food" })).unit).toBe(
      "g",
    );
    const [line] = await db.select().from(schema.purchaseOrderLines).where(eq(schema.purchaseOrderLines.orderId, po));
    expect(line!.quantity).toBe("5.0000"); // même nombre, nouvelle unité
    expect((await getProduct(A.ctx, commande))?.used).toBe(true);

    const seuil = (await createProduct(A.ctx, { name: "Sel seuil", unit: "kg", category: "food" })).id;
    await saveStockSettings(A.ctx, est, [{ itemId: seuil, minStock: "", targetStock: "" }]); // seuils vides : pas d'usage
    await updateProduct(A.ctx, seuil, { name: "Sel seuil", unit: "g", category: "food" });
    await saveStockSettings(A.ctx, est, [{ itemId: seuil, minStock: "500", targetStock: "" }]);
    expect((await updateProduct(A.ctx, seuil, { name: "Sel seuil", unit: "kg", category: "food" })).unit).toBe("kg");

    const prix = (
      await createProduct(A.ctx, { name: "Poivre prix", unit: "kg", category: "food", catalogPriceHt: "20" })
    ).id;
    await updateProduct(A.ctx, prix, { name: "Poivre prix", unit: "kg", category: "food", catalogPriceHt: "22" }); // historique en €/kg
    expect(
      (await updateProduct(A.ctx, prix, { name: "Poivre prix", unit: "g", category: "food", catalogPriceHt: "0,022" }))
        .unit,
    ).toBe("g");
  });

  it("valorise à une date passée au prix catalogue alors en vigueur, d'après l'historique", async () => {
    const co = await createCompany(A.ctx, { legalName: "Catalogue SAS" });
    const e = (await createEstablishment(A.ctx, { companyId: co.id, name: "Catalogue Nantes" })).id;
    const huile = (
      await createProduct(A.ctx, { name: "Huile catalogue", unit: "L", category: "food", catalogPriceHt: "10" })
    ).id;
    // Produit créé et tarifé le 5 janvier, prix changé ensuite (aujourd'hui) à 12.
    await db
      .update(schema.purchaseItems)
      .set({ catalogPriceDate: "2026-01-05", createdAt: new Date("2026-01-05T09:00:00Z") })
      .where(eq(schema.purchaseItems.id, huile));
    await updateProduct(A.ctx, huile, { name: "Huile catalogue", unit: "L", category: "food", catalogPriceHt: "12" });
    expect((await lastPricesUnchecked(A.ctx, [e], null, [huile])).get(huile)?.price).toBe("12.000000");
    expect((await lastPricesUnchecked(A.ctx, [e], "2026-02-28", [huile])).get(huile)?.price).toBe("10.000000");
    expect(await lastPricesUnchecked(A.ctx, [e], "2025-12-31", [huile])).toEqual(new Map()); // avant la création du produit : inconnu
    const inv = (await createInventory(A.ctx, { establishmentId: e, countDate: "2026-02-28" })).id;
    await saveInventoryCounts(A.ctx, inv, [{ itemId: huile, quantity: "3" }]);
    expect((await validateInventory(A.ctx, inv)).toFixed()).toBe("30.00");

    // Mercuriale importée : le prix daté au plus tard à la date l'emporte, même si la fiche porte un prix futur.
    const vinaigre = (await createProduct(A.ctx, { name: "Vinaigre catalogue", unit: "L", category: "food" })).id;
    await db
      .update(schema.purchaseItems)
      .set({ catalogPriceHt: "4", catalogPriceDate: "2099-01-01" })
      .where(eq(schema.purchaseItems.id, vinaigre));
    await db.insert(schema.catalogPriceChanges).values([
      {
        organizationId: A.ctx.organizationId,
        itemId: vinaigre,
        supplierId: sup,
        oldPriceHt: null,
        newPriceHt: "3",
        effectiveDate: "2026-02-01",
        source: "import",
        createdBy: A.ctx.userId,
      },
      {
        organizationId: A.ctx.organizationId,
        itemId: vinaigre,
        supplierId: sup,
        oldPriceHt: "3",
        newPriceHt: "4",
        effectiveDate: "2099-01-01",
        source: "import",
        createdBy: A.ctx.userId,
      },
    ]);
    const p = (await lastPricesUnchecked(A.ctx, [e], "2026-03-01", [vinaigre])).get(vinaigre);
    expect([p?.price, p?.date, p?.source]).toEqual(["3.000000", "2026-02-01", "catalogue"]);
    expect(await lastPricesUnchecked(A.ctx, [e], "2026-01-15", [vinaigre])).toEqual(new Map()); // ancien prix d'un import : non repris
    expect(await lastPricesUnchecked(B.ctx, [e], "2026-03-01", [vinaigre])).toEqual(new Map());

    // Mercuriale à effet futur (14 au 15 décembre) saisie le 20 novembre, puis prix changé à la main (15) le 29 novembre :
    // l'ancien prix du changement manuel (14) n'a jamais été en vigueur le 1er novembre, il n'est donc pas repris.
    const sel = (
      await createProduct(A.ctx, { name: "Sel catalogue", unit: "kg", category: "food", catalogPriceHt: "10" })
    ).id;
    await db
      .update(schema.purchaseItems)
      .set({ catalogPriceHt: "14", catalogPriceDate: "2026-12-15", createdAt: new Date("2026-01-05T09:00:00Z") })
      .where(eq(schema.purchaseItems.id, sel));
    await db.insert(schema.catalogPriceChanges).values({
      organizationId: A.ctx.organizationId,
      itemId: sel,
      supplierId: sup,
      oldPriceHt: "10",
      newPriceHt: "14",
      effectiveDate: "2026-12-15",
      source: "import",
      createdBy: A.ctx.userId,
      createdAt: new Date("2026-11-20T09:00:00Z"),
    });
    await db.insert(schema.catalogPriceChanges).values({
      organizationId: A.ctx.organizationId,
      itemId: sel,
      supplierId: null,
      oldPriceHt: "14",
      newPriceHt: "15",
      effectiveDate: "2026-11-29",
      source: "manual",
      createdBy: A.ctx.userId,
      createdAt: new Date("2026-11-29T09:00:00Z"),
    });
    await db
      .update(schema.purchaseItems)
      .set({ catalogPriceHt: "15", catalogPriceDate: "2026-11-29" })
      .where(eq(schema.purchaseItems.id, sel));
    expect(await lastPricesUnchecked(A.ctx, [e], "2026-11-01", [sel])).toEqual(new Map()); // pas 14
    expect((await lastPricesUnchecked(A.ctx, [e], "2026-11-29", [sel])).get(sel)?.price).toBe("15.000000");
  });
});

describe("Famille en un geste", () => {
  it("famille changée en un geste, vide = sans famille, jamais chez une autre organisation (v0.229)", async () => {
    expect(await setProductFamily(A.ctx, farine, "  Épicerie   sèche ")).toBe("Épicerie sèche");
    expect((await getProduct(A.ctx, farine))!.item.family).toBe("Épicerie sèche");
    await expect(setProductFamily(B.ctx, farine, "Piège")).rejects.toThrow("Produit introuvable");
    expect(await setProductFamily(A.ctx, farine, "")).toBeNull();
    expect((await getProduct(A.ctx, farine))!.item.family).toBeNull();
  });
});

describe("Perte supérieure au stock connu", () => {
  it("enregistrée, mais signalée avec le stock connu (1 500 kg tapés pour 1 500 g)", async () => {
    const known = (await stockLevels(A.ctx, est, { asOf: "2026-11-30" })).find((r) => r.item.id === farine)!.quantity!;
    const typo = await recordLoss(A.ctx, {
      establishmentId: est,
      itemId: farine,
      lossDate: "2026-11-30",
      quantity: "1500",
      unit: "kg",
      reason: "casse",
    });
    expect(typo.quantity).toBe("1500.0000");
    expect(typo.beyondStock?.known.toString()).toBe(known.toString());
    await cancelLoss(A.ctx, typo.id, "faute de frappe");
  });
});

describe("Produit archivé pendant un comptage (appli Commande, tour 50)", () => {
  it("reste sur la feuille s'il est déjà compté, sinon il en sort", async () => {
    const product = async (name: string) => (await createProduct(A.ctx, { name, unit: "kg", category: "food" })).id;
    const compte = await product("Tour50 compté");
    const oublie = await product("Tour50 pas compté");
    await setProductArchived(A.ctx, compte, true);
    await setProductArchived(A.ctx, oublie, true);
    const ids = async (keep: string[]) => (await listItems(A.ctx, undefined, keep)).map((i) => i.id);
    expect(await ids([])).not.toContain(compte);
    expect(await ids([compte])).toContain(compte);
    expect(await ids([compte])).not.toContain(oublie);
    expect((await listItems(B.ctx, undefined, [compte])).map((i) => i.id)).not.toContain(compte);
  });
});

describe("Pertes au colis (appli Commande, tour 71)", () => {
  const loss = (itemId: string, packShown?: string) =>
    recordLoss(A.ctx, {
      establishmentId: est,
      itemId,
      lossDate: "2026-11-10",
      quantity: "2",
      unit: "colis",
      reason: "casse",
      packShown,
    });

  it("produit compté au colis : la perte s'enregistre, avec ou sans contenu de colis", async () => {
    for (const packSize of [undefined, "6"]) {
      const name = `Tour71 colis ${packSize ?? "seul"}`;
      const { id } = await createProduct(A.ctx, { name, unit: "colis", category: "food", packSize });
      expect((await loss(id)).quantity).toBe("2.0000");
    }
  });

  it("perte gardée sans réseau, colis changé depuis : refusée avec l'ancien et le nouveau colis", async () => {
    const product = { name: "Tour71 eau", unit: "bouteille" as const, category: "food" as const, packLabel: "Pack" };
    const { id } = await createProduct(A.ctx, { ...product, packSize: "6" });
    expect((await loss(id, "pack de 6")).quantity).toBe("12.0000");
    await updateProduct(A.ctx, id, { ...product, packSize: "12" });
    await expect(loss(id, "pack de 6")).rejects.toThrow(/\(pack de 6, maintenant pack de 12\)/);
    expect((await loss(id, "pack de 12")).quantity).toBe("24.0000");
  });
});
