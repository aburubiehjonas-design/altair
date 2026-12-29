import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, gte } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createProduct } from "@/lib/services/purchasing/products";
import { lastPricesUnchecked } from "@/lib/services/purchasing/stock-prix";
import { getRecipe } from "@/lib/services/purchasing/recipes-lecture";
import { saveRecipe } from "@/lib/services/purchasing/recipes";
import { priceHistory } from "@/lib/services/purchasing/purchases-analyse";
import { savePennylaneToken } from "@/lib/services/finance/pennylane-connexion";
import { syncPennylane } from "@/lib/services/finance/pennylane";
import {
  confirmInvoiceLabel,
  createItemFromInvoiceLabel,
  pennylanePriceReview,
  refreshPennylanePricesUnchecked,
} from "@/lib/services/finance/pennylane-prices";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import type { Fetcher } from "@/lib/pennylane/client";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives ; Pennylane simulé (aucun appel réseau).
let A: Awaited<ReturnType<typeof makeTenant>>,
  B: Awaited<ReturnType<typeof makeTenant>>,
  V: Awaited<ReturnType<typeof makeTenant>>;
let est: string, ent: string, pdt: string, poivre: string, recipe: string;
const TODAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
const daysAgo = (n: number) => {
  const d = new Date(`${TODAY}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
};
const res = (status: number, body: unknown): Awaited<ReturnType<Fetcher>> => ({
  status,
  headers: { get: () => null },
  text: async () => JSON.stringify(body),
});
const page = (items: unknown[]) => res(200, { has_more: false, next_cursor: null, items });
let invoices: { id: number; number: string; date: string; amount: string; supplier: string; lines: unknown[] }[] = [];
const fake: Fetcher = async (url) => {
  const path = new URL(url).pathname.replace(/^.*\/v2/, "");
  if (path === "/me") return res(200, { company: { id: 1, name: "Brasserie SAS" } });
  if (path === "/supplier_invoices")
    return page(
      invoices.map((i) => ({
        id: i.id,
        invoice_number: i.number,
        date: i.date,
        amount: i.amount,
        payment_status: "to_be_paid",
        supplier: { name: i.supplier },
      })),
    );
  const m = path.match(/^\/supplier_invoices\/(\d+)\/invoice_lines$/);
  if (m) return page(invoices.find((i) => String(i.id) === m[1])?.lines ?? []);
  if (path === "/customer_invoices" || path === "/transactions") return page([]);
  return res(403, {});
};
const line = (label: string, quantity: string, unit: string, pu: string, total: string) => ({
  label,
  quantity,
  unit,
  raw_currency_unit_price: pu,
  currency_amount_before_tax: total,
});

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Brasserie");
  B = await makeTenant("Voisin");
  V = await makeTenant("Brasserie", "viewer");
  await db
    .update(schema.memberships)
    .set({ organizationId: A.ctx.organizationId })
    .where(eq(schema.memberships.userId, V.userId));
  V.ctx.organizationId = A.ctx.organizationId;
  const co = await createCompany(A.ctx, { legalName: "Brasserie SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie Paris" })).id;
  ent = (await createProduct(A.ctx, { name: "Entrecôte de bœuf", unit: "kg", category: "food" })).id;
  pdt = (await createProduct(A.ctx, { name: "Pommes de terre", unit: "kg", category: "food", packSize: "10" })).id;
  poivre = (
    await createProduct(A.ctx, { name: "Poivre noir moulu", unit: "g", category: "food", supplierRef: "POI-500" })
  ).id;
  recipe = (
    await saveRecipe(A.ctx, null, {
      name: "Entrecôte frites sauce poivre",
      course: "plat",
      portions: "1",
      sellingPriceTtc: "24,20",
      vatRate: "0.10",
      lines: [
        { itemId: ent, quantity: "300", unit: "g" },
        { itemId: pdt, quantity: "250", unit: "g" },
        { itemId: poivre, quantity: "4", unit: "g" },
      ],
    })
  ).id;
  invoices = [
    {
      id: 1,
      number: "BM-100",
      date: daysAgo(20),
      amount: "21.10",
      supplier: "Boucherie Martin",
      lines: [line("ENTRECOTE BOEUF", "4", "kg", "5.00", "20.00"), line("Frais de livraison", "1", "", "1.10", "1.10")],
    },
    {
      id: 2,
      number: "PR-7",
      date: daysAgo(10),
      amount: "19.00",
      supplier: "Primeurs Démo",
      lines: [line("Pommes de terre", "2", "colis", "9.50", "19.00")],
    },
    {
      id: 3,
      number: "EP-3",
      date: daysAgo(10),
      amount: "26.00",
      supplier: "Épices du Sud",
      lines: [
        { ...line("Poivre 500 g", "1", "piece", "19.00", "19.00"), product_reference: "POI-500" },
        line("Fleur de sel Guérande", "2", "kg", "3.50", "7.00"),
      ],
    },
    {
      id: 4,
      number: "AV-1",
      date: daysAgo(5),
      amount: "-20.00",
      supplier: "Boucherie Martin",
      lines: [line("ENTRECOTE BOEUF", "4", "kg", "1.00", "4.00")],
    },
  ];
  await savePennylaneToken(A.ctx, est, "pl-test-token-0123456789abcdef", db, fake);
});
afterAll(async () => {
  await pool.end();
});

describe("Prix des articles et coût des fiches depuis les factures Pennylane", () => {
  it("la synchronisation relie les lignes et le coût de la fiche suit la facture", async () => {
    await syncPennylane(A.ctx, est, db, fake);
    const p = await lastPricesUnchecked(A.ctx, [est], null, [ent, pdt, poivre]);
    expect(p.get(ent)).toMatchObject({ price: "5.000000", source: "pennylane", supplier: "Boucherie Martin" });
    expect(p.get(pdt)).toMatchObject({ price: "0.950000", source: "pennylane" }); // 2 colis de 10 kg pour 19 €
    // « piece » n'est pas convertible en grammes : le poivre reste sans prix (donnée manquante), pas de prix inventé.
    expect(p.get(poivre)).toBeUndefined();
    const r = (await getRecipe(A.ctx, recipe))!;
    expect(r.cost.totalCost).toBeNull(); // un ingrédient sans prix : coût incomplet, jamais sous-estimé
    const rows = await db
      .select()
      .from(schema.pennylaneItemPrices)
      .where(eq(schema.pennylaneItemPrices.organizationId, A.ctx.organizationId));
    expect(rows.map((x) => x.label).sort()).toEqual(["ENTRECOTE BOEUF", "Pommes de terre"]); // avoir et frais de port écartés
  });

  it("à confirmer une fois : la correspondance sert pour les factures suivantes ; création d'article en un clic", async () => {
    const review = await pennylanePriceReview(V.ctx, est);
    expect(review.toConfirm.map((t) => t.label).sort()).toEqual(["Fleur de sel Guérande"]);
    await expect(
      confirmInvoiceLabel(V.ctx, {
        establishmentId: est,
        supplier: "Épices du Sud",
        label: "Fleur de sel Guérande",
        itemId: null,
      }),
    ).rejects.toThrow(PermissionDeniedError);
    const c = await createItemFromInvoiceLabel(A.ctx, {
      establishmentId: est,
      supplier: "Épices du Sud",
      label: "Fleur de sel Guérande",
      name: "Fleur de sel",
      unit: "kg",
      category: "food",
    });
    expect((await lastPricesUnchecked(A.ctx, [est], null, [c.itemId])).get(c.itemId)).toMatchObject({
      price: "3.500000",
      source: "pennylane",
    });
    expect((await pennylanePriceReview(A.ctx, est)).toConfirm).toEqual([]);
    // Le poivre est vendu au pot de 500 g : la fiche passe en conditionnement, le prix devient 0,038 €/g.
    await db.update(schema.purchaseItems).set({ packSize: "500" }).where(eq(schema.purchaseItems.id, poivre));
    invoices[2]!.lines[0] = { ...line("Poivre 500 g", "1", "colis", "19.00", "19.00"), product_reference: "POI-500" };
    await db.update(schema.pennylaneRecords).set({ lines: null }).where(eq(schema.pennylaneRecords.number, "EP-3"));
    await syncPennylane(A.ctx, est, db, fake);
    expect((await lastPricesUnchecked(A.ctx, [est], null, [poivre])).get(poivre)).toMatchObject({
      price: "0.038000",
      source: "pennylane",
    });
    const r = (await getRecipe(A.ctx, recipe))!;
    // 0,3 kg × 5 + 0,25 kg × 0,95 + 4 g × 0,038 = 1,5 + 0,2375 + 0,152 = 1,8895
    expect(r.cost.totalCost!.toFixed()).toBe("1.89"); // arrondi au centime
  });

  it("plus de 2 000 lignes : un article acheté avant elles garde son dernier prix, le compte est juste (C19-189)", async () => {
    const P = schema.pennylaneItemPrices;
    const before = await pennylanePriceReview(A.ctx, est);
    const [some] = await db.select().from(P).where(eq(P.itemId, ent));
    const extra = Array.from({ length: 2100 }, (_, i) => ({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      recordId: some!.recordId,
      lineIndex: 1000 + i,
      itemId: pdt,
      invoiceDate: daysAgo(1),
      supplierName: "Primeurs Démo",
      label: "Pommes de terre",
      quantity: "1",
      unitPriceHt: "0.90",
      method: some!.method,
    }));
    for (let i = 0; i < extra.length; i += 500) await db.insert(P).values(extra.slice(i, i + 500));
    const after = await pennylanePriceReview(A.ctx, est);
    expect(after.linkedLines).toBe(before.linkedLines + 2100);
    expect(after.latest.map((l) => l.itemId).sort()).toEqual(before.latest.map((l) => l.itemId).sort());
    expect(after.latest.find((l) => l.itemId === ent)).toMatchObject({ price: "5.000000", lines: 1 });
    expect(after.latest.find((l) => l.itemId === pdt)).toMatchObject({ price: "0.900000", lines: 2101 });
    await db.delete(P).where(gte(P.lineIndex, 1000));
  });

  it("produit relié : une ligne offerte plus récente ne remplace pas le dernier prix payé (C03-287)", async () => {
    const P = schema.pennylaneItemPrices;
    const [some] = await db.select().from(P).where(eq(P.itemId, ent));
    const { id: _id, ...copie } = some!;
    await db.insert(P).values({ ...copie, lineIndex: 1000, invoiceDate: daysAgo(1), unitPriceHt: "0" });
    const { latest } = await pennylanePriceReview(A.ctx, est);
    expect(latest.find((l) => l.itemId === ent)).toMatchObject({ price: "5.000000", lines: 2 });
    await db.delete(P).where(gte(P.lineIndex, 1000));
  });

  it("nouvelle facture plus chère : le coût de la fiche se met à jour tout seul ; historique et isolation", async () => {
    invoices.push({
      id: 5,
      number: "BM-101",
      date: daysAgo(1),
      amount: "27.50",
      supplier: "Boucherie Martin",
      lines: [line("ENTRECOTE BOEUF", "5", "kg", "5.50", "27.50")],
    });
    await syncPennylane(A.ctx, est, db, fake);
    expect((await lastPricesUnchecked(A.ctx, [est], null, [ent])).get(ent)).toMatchObject({
      price: "5.500000",
      supplier: "Boucherie Martin",
    });
    expect((await lastPricesUnchecked(A.ctx, [est], daysAgo(2), [ent])).get(ent)).toMatchObject({ price: "5.000000" }); // prix à une date passée
    const r = (await getRecipe(A.ctx, recipe))!;
    expect(r.cost.totalCost!.toFixed()).toBe("2.04"); // 0,3 × 5,50 + 0,2375 + 0,152
    const h = (await priceHistory(A.ctx, ent))!;
    expect(h.points.map((x) => [x.unitPriceHt, x.source, x.invoiceNumber])).toEqual([
      ["5.000000", "pennylane", "BM-100"],
      ["5.500000", "pennylane", "BM-101"],
    ]);
    expect(h.points[1]!.changePct).toBe("10.0");
    await expect(pennylanePriceReview(B.ctx, est)).rejects.toThrow();
    expect((await lastPricesUnchecked(B.ctx, [est], null, [ent])).size).toBe(0);
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(eq(schema.auditLog.organizationId, A.ctx.organizationId), eq(schema.auditLog.action, "invoice_label.link")),
      );
    expect(audit.length).toBe(1);
  });

  it("recalcul sans changement : mêmes lignes (idempotent)", async () => {
    const a = await refreshPennylanePricesUnchecked(A.ctx.organizationId, est);
    const b = await refreshPennylanePricesUnchecked(A.ctx.organizationId, est);
    expect(b).toEqual(a);
    expect(a.toConfirm).toBe(0);
  });
});
