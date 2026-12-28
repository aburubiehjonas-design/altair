import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct } from "@/lib/services/purchasing/products";
import { saveStockSettings } from "@/lib/services/purchasing/stocks-niveaux";
import { createInventory, saveInventoryCounts, validateInventory } from "@/lib/services/purchasing/stock";
import { saveRecipe } from "@/lib/services/purchasing/recipes";
import { applyPriceList } from "@/lib/services/purchasing/price-import";
import { savePurchaseControl } from "@/lib/services/purchasing/purchase-settings";
import { createOrder, saveOrderDraft, sendOrder } from "@/lib/services/purchasing/orders";
import { getOrder } from "@/lib/services/purchasing/orders-lecture";
import { receiveOrder } from "@/lib/services/purchasing/orders-reception";
import { createCreditRequest } from "@/lib/services/finance/credit-requests";
import { organizationPriceRises } from "@/lib/services/purchasing/price-rises";
import { listAlerts } from "@/lib/services/core/alerts";
import type { AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";
import { aLaDate } from "../aides/horloge";

aLaDate("2026-12-28T11:00:00Z");

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, sup: string, saumon: string, citron: string;
const TODAY = "2026-11-28";
const line = (label: string, price: string, unit: "kg" | "pièce" = "kg") => ({
  label,
  category: "food" as const,
  quantity: "10",
  unit,
  unitPriceHt: price,
  vatRate: "5,5",
  trackPrice: true,
});

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Alerte");
  const co = await createCompany(A.ctx, { legalName: "Alerte SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Alerte Paris" })).id;
  sup = (await createSupplier(A.ctx, { name: "Marée" })).id;
  saumon = (await createProduct(A.ctx, { name: "Saumon", unit: "kg", category: "food" })).id;
  citron = (await createProduct(A.ctx, { name: "Citron", unit: "pièce", category: "food" })).id;
  await createInvoice(A.ctx, {
    establishmentId: est,
    supplierId: sup,
    invoiceNumber: "S1",
    invoiceDate: "2026-11-01",
    lines: [line("Saumon", "20.00"), line("Citron", "0.30", "pièce")],
  });
  await createInvoice(A.ctx, {
    establishmentId: est,
    supplierId: sup,
    invoiceNumber: "S2",
    invoiceDate: "2026-11-20",
    lines: [line("Saumon", "26.00")],
  }); // +30 %
  const inv = (await createInventory(A.ctx, { establishmentId: est, countDate: "2026-11-21" })).id;
  await saveInventoryCounts(A.ctx, inv, [
    { itemId: saumon, quantity: "1" },
    { itemId: citron, quantity: "0" },
  ]);
  await validateInventory(A.ctx, inv);
  await saveStockSettings(A.ctx, est, [{ itemId: saumon, minStock: "3", targetStock: "5" }]);
  await applyPriceList(A.ctx, sup, {
    fileName: "maree.csv",
    effectiveDate: "2026-11-25",
    lines: [{ itemId: citron, priceHt: "0.45" }],
  }); // +50 %
  await saveRecipe(A.ctx, null, {
    name: "Gravlax",
    course: "entree",
    portions: "1",
    sellingPriceTtc: "11,00",
    vatRate: "0.10",
    targetMarginPct: "75",
    lines: [{ itemId: saumon, quantity: "150", unit: "g" }],
  });
});
afterAll(async () => {
  await pool.end();
});

describe("Centre d'alertes", () => {
  it("regroupe hausses de prix, stocks bas et marges sous l'objectif", async () => {
    const alerts = await listAlerts(A.ctx, [est], TODAY);
    const by = (k: string) => alerts.filter((a) => a.kind === k).map((a) => a.title);
    expect(by("prix").sort()).toEqual(["Citron : +50 %", "Saumon : +30 %"]);
    expect(by("stock").sort()).toEqual(["Citron : rupture", "Saumon : sous le minimum"]);
    // 0,15 × 26 = 3,90 € pour 10 € HT : marge 61 % < 75 %
    expect(by("marge")).toEqual(["Gravlax : marge 61 %"]);
    // Surstock (FIN-STOCK-007) : aucun seuil réglé, donc aucune alerte (aucun seuil inventé).
    expect(by("surstock")).toEqual([]);
  });

  it("n'affiche que ce que le rôle peut consulter", async () => {
    const chef: AccessContext = { ...A.ctx, role: "chef" };
    const kinds = new Set((await listAlerts(chef, [est], TODAY)).map((a) => a.kind));
    expect(kinds.has("stock") && kinds.has("marge")).toBe(true);
    expect(await listAlerts(A.ctx, [], TODAY)).not.toContainEqual(expect.objectContaining({ kind: "stock" }));
  });
});

describe("Hausses de prix : seuil réglable, fenêtre glissante, impact annuel (FIN-PURCH-004, 005)", () => {
  let T: Awaited<ReturnType<typeof makeTenant>>, e1: string, e2: string, s2: string;
  const titles = async (ests: string[]) =>
    (await listAlerts(T.ctx, ests, TODAY))
      .filter((a) => a.kind === "prix")
      .map((a) => a.title)
      .sort();
  beforeAll(async () => {
    T = await makeTenant("Seuil");
    const co = await createCompany(T.ctx, { legalName: "Seuil SAS" });
    e1 = (await createEstablishment(T.ctx, { companyId: co.id, name: "Seuil Paris" })).id;
    e2 = (await createEstablishment(T.ctx, { companyId: co.id, name: "Seuil Lyon" })).id;
    s2 = (await createSupplier(T.ctx, { name: "Primeur" })).id;
    for (const e of [e1, e2]) {
      await createInvoice(T.ctx, {
        establishmentId: e,
        supplierId: s2,
        invoiceNumber: `P1-${e}`,
        invoiceDate: "2026-11-01",
        lines: [line("Thym", "10.00"), line("Poivre", "10.00"), line("Tomates E2E", "12.345")],
      });
      await createInvoice(T.ctx, {
        establishmentId: e,
        supplierId: s2,
        invoiceNumber: `P2-${e}`,
        invoiceDate: "2026-11-20",
        lines: [line("Thym", "10.40"), line("Poivre", "10.60"), line("Tomates E2E", "15.90")],
      });
    }
    // Hausse ancienne, hors de la fenêtre de 90 jours : plus d'alerte.
    await createInvoice(T.ctx, {
      establishmentId: e1,
      supplierId: s2,
      invoiceNumber: "OLD1",
      invoiceDate: "2026-05-01",
      lines: [line("Sel", "10.00")],
    });
    await createInvoice(T.ctx, {
      establishmentId: e1,
      supplierId: s2,
      invoiceNumber: "OLD2",
      invoiceDate: "2026-06-01",
      lines: [line("Sel", "13.00")],
    });
  });

  it("même hausse dans deux restaurants : l'impact annoncé est celui des deux (C03-150)", async () => {
    const impact = async (ests: string[]) =>
      (await listAlerts(T.ctx, ests, TODAY)).find((a) => a.title.startsWith("Poivre"))!.detail;
    // (10,60 − 10,00) × 20 kg par restaurant.
    expect(await impact([e1])).toMatch(/\+12,00\s€ HT par an/);
    const both = await impact([e1, e2]);
    expect(both).toContain("Seuil Lyon");
    expect(both).toMatch(/\+24,00\s€ HT par an/);
  });

  it("défaut du cahier des charges : plus de 5 % sur 90 jours ; +4 % muet, +6 % en alerte, regroupé par établissement", async () => {
    expect(await titles([e1, e2])).toEqual(["Poivre : +6 %", "Tomates E2E : +28,8 %"]);
    const poivre = (await listAlerts(T.ctx, [e1, e2], TODAY)).find((a) => a.title === "Poivre : +6 %")!;
    expect(poivre.detail).toMatch(
      /^Seuil Paris, Seuil Lyon · 10,00 € → 10,60 € HT \/ kg, du 01\/11\/2026 au 20\/11\/2026 \(facture, fenêtre 90 jours, seuil 5 %\)/,
    );
    // (10,60 − 10) × 20 kg achetés sur 12 mois dans chacun des deux restaurants (C03-150), moins de 12 mois d'historique : estimation sans extrapolation.
    expect(poivre.detail).toMatch(/· À volume constant : \+24,00\s€ HT par an \(estimation\)$/);
  });

  it("seuil de l'organisation à 20 %, puis surcharge d'un établissement", async () => {
    await savePurchaseControl(T.ctx, {
      establishmentId: null,
      riseThresholdPct: "20",
      riseWindowDays: "",
      receptionTolerancePct: "",
    });
    expect(await titles([e1, e2])).toEqual(["Tomates E2E : +28,8 %"]);
    await savePurchaseControl(T.ctx, {
      establishmentId: e1,
      riseThresholdPct: "3",
      riseWindowDays: "",
      receptionTolerancePct: "",
    });
    expect(await titles([e1])).toEqual(["Poivre : +6 %", "Thym : +4 %", "Tomates E2E : +28,8 %"]);
    expect(await titles([e2])).toEqual(["Tomates E2E : +28,8 %"]);
    // Page des prix (niveau organisation) : seuil de l'organisation, impact annuel en Figure estimée.
    const org = await organizationPriceRises(T.ctx, TODAY);
    expect(org.control.riseThresholdPct).toBe("20");
    const tom = [...org.byItem.values()].find((r) => r.item.name === "Tomates E2E")!;
    expect([tom.alert, tom.measure.pct!.toFixed(1), tom.impact.status, tom.impact.value]).toEqual([
      true,
      "28.8",
      "estimated",
      "142.20",
    ]); // 3,555 × 40
    const sel = [...org.byItem.values()].find((r) => r.item.name === "Sel")!;
    expect([sel.alert, sel.measure.pct!.toFixed(0)]).toEqual([false, "0"]);
    expect(sel.impact).toMatchObject({ value: null, status: "missing" });
    // Fenêtre de 365 jours : la hausse du Sel (+30 %) rentre dans la fenêtre.
    await savePurchaseControl(T.ctx, {
      establishmentId: null,
      riseThresholdPct: "20",
      riseWindowDays: "365",
      receptionTolerancePct: "",
    });
    expect(await titles([e2])).toEqual(["Tomates E2E : +28,8 %"]);
    expect(await titles([e1])).toContain("Sel : +30 %");
  });

  it("mercuriale appliquée le jour d'une réception : son prix est le prix courant (scénario e2e « tarifs et alertes »)", async () => {
    const tom = (await createProduct(T.ctx, { name: "Tomates jour", unit: "kg", category: "food" })).id;
    const e3 = (
      await createEstablishment(T.ctx, {
        companyId: (await createCompany(T.ctx, { legalName: "Jour SAS" })).id,
        name: "Seuil Jour",
      })
    ).id;
    await createInvoice(T.ctx, {
      establishmentId: e3,
      supplierId: s2,
      invoiceNumber: "J1",
      invoiceDate: "2026-11-05",
      lines: [line("Tomates jour", "12.345")],
    });
    const po = (await createOrder(T.ctx, { establishmentId: e3, supplierId: s2, expectedDate: TODAY })).id;
    await saveOrderDraft(T.ctx, po, {
      expectedDate: TODAY,
      lines: [{ itemId: tom, amount: "3", unitPriceHt: "12.345" }],
    });
    await sendOrder(T.ctx, po);
    const o = (await getOrder(T.ctx, po))!;
    await receiveOrder(T.ctx, po, {
      receivedDate: TODAY,
      lines: [{ lineId: o.lines[0]!.line.id, receivedQuantity: "2", receivedUnitPriceHt: "12.345" }],
    });
    await applyPriceList(T.ctx, s2, {
      fileName: "jour.csv",
      effectiveDate: TODAY,
      lines: [{ itemId: tom, priceHt: "15.90" }],
    });
    expect(await titles([e3])).toContain("Tomates jour : +28,8 %");
  });

  it("écart de réception : alerte jusqu'à la demande d'avoir", async () => {
    const sel = (await createProduct(T.ctx, { name: "Fleur de sel", unit: "kg", category: "food" })).id;
    const po = (await createOrder(T.ctx, { establishmentId: e2, supplierId: s2, expectedDate: "2026-11-20" })).id;
    await saveOrderDraft(T.ctx, po, {
      expectedDate: "2026-11-20",
      lines: [{ itemId: sel, amount: "10", unitPriceHt: "2" }],
    });
    await sendOrder(T.ctx, po);
    const o = (await getOrder(T.ctx, po))!;
    await receiveOrder(T.ctx, po, {
      receivedDate: "2026-11-21",
      lines: [{ lineId: o.lines[0]!.line.id, receivedQuantity: "8", receivedUnitPriceHt: "2" }],
    });
    const rec = (await listAlerts(T.ctx, [e2], TODAY)).filter((a) => a.kind === "reception");
    expect(rec).toHaveLength(1);
    expect(rec[0]!.detail).toMatch(/Seuil Lyon · reçue le 21\/11\/2026 · Fleur de sel · tolérance 0 %/);
    expect(rec[0]!.href).toBe(`/achats/commandes/${po}`);
    await createCreditRequest(T.ctx, {
      establishmentId: e2,
      supplierId: s2,
      requestDate: "2026-11-22",
      purchaseOrderId: po,
      lines: [{ itemId: sel, label: "Fleur de sel", unit: "kg", reason: "manquant", quantity: "2", unitPriceHt: "2" }],
    });
    expect((await listAlerts(T.ctx, [e2], TODAY)).filter((a) => a.kind === "reception")).toEqual([]);
  });
});
