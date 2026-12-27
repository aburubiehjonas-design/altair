import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct } from "@/lib/services/purchasing/products";
import { purchaseDashboard } from "@/lib/services/purchasing/purchase-dashboard";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { D } from "@/lib/finance";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, est2: string, estB: string, primeur: string, boucher: string, tomate: string, boeuf: string;
const TODAY = "2026-12-13";

async function order(o: {
  est: string;
  sup: string;
  status: string;
  receivedDate?: string;
  fee?: string;
  lines: { item: string; qty: string; price: string; received?: string }[];
}) {
  const linesHt = o.lines.reduce((t, l) => t.plus(new D(l.qty).times(l.price)), new D(0));
  const [po] = await db
    .insert(schema.purchaseOrders)
    .values({
      organizationId: A.ctx.organizationId,
      establishmentId: o.est,
      supplierId: o.sup,
      status: "draft",
      expectedDate: o.receivedDate ?? TODAY,
      linesHt: linesHt.toFixed(2),
      deliveryFeeHt: o.fee ?? "0",
      totalHt: linesHt.plus(o.fee ?? "0").toFixed(2),
      receivedDate: o.receivedDate ?? null,
      createdBy: A.ctx.userId,
    })
    .returning();
  let pos = 0;
  for (const l of o.lines) {
    const received = o.status === "received" ? (l.received ?? l.qty) : null;
    await db.insert(schema.purchaseOrderLines).values({
      organizationId: A.ctx.organizationId,
      orderId: po!.id,
      position: pos++,
      itemId: l.item,
      quantity: l.qty,
      unitPriceHt: l.price,
      lineHt: new D(l.qty).times(l.price).toFixed(2),
      receivedQuantity: received,
      receivedUnitPriceHt: received ? l.price : null,
      receivedLineHt: received ? new D(received).times(l.price).toFixed(2) : null,
    });
  }
  // Les lignes d'un bon envoyé sont figées (déclencheur) : le bon passe à son statut après ses lignes.
  if (o.status !== "draft")
    await db.update(schema.purchaseOrders).set({ status: o.status }).where(eq(schema.purchaseOrders.id, po!.id));
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("TableauAchats");
  B = await makeTenant("AutreTableau");
  const co = await createCompany(A.ctx, { legalName: "Tableau SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Tableau" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Deux" })).id;
  const coB = await createCompany(B.ctx, { legalName: "Autre SAS" });
  estB = (await createEstablishment(B.ctx, { companyId: coB.id, name: "Autre" })).id;
  primeur = (await createSupplier(A.ctx, { name: "Primeur Test" })).id;
  boucher = (await createSupplier(A.ctx, { name: "Boucherie Test" })).id;
  tomate = (await createProduct(A.ctx, { name: "Tomate ronde", unit: "kg", category: "food", family: "Légumes" })).id;
  boeuf = (await createProduct(A.ctx, { name: "Paleron", unit: "kg", category: "food", family: "Viandes" })).id;
  // Décembre N-1 (période N-1 couverte : première réception le 20/11/2025).
  await order({
    est,
    sup: primeur,
    status: "received",
    receivedDate: "2025-11-20",
    lines: [{ item: tomate, qty: "10", price: "2" }],
  });
  await order({
    est,
    sup: primeur,
    status: "received",
    receivedDate: "2025-12-05",
    lines: [{ item: tomate, qty: "50", price: "2" }],
  });
  // Semaine d'avant (30/11 au 06/12) et semaine en cours (07/12 au 13/12).
  await order({
    est,
    sup: boucher,
    status: "received",
    receivedDate: "2026-12-02",
    lines: [{ item: boeuf, qty: "10", price: "15" }],
  });
  await order({
    est,
    sup: primeur,
    status: "received",
    receivedDate: "2026-12-08",
    fee: "12.50",
    lines: [
      { item: tomate, qty: "20", price: "2", received: "18" },
      { item: boeuf, qty: "2", price: "15" },
    ],
  });
  // Pas encore reçue, annulée, autre établissement : jamais dans les achats reçus.
  await order({ est, sup: boucher, status: "sent", lines: [{ item: boeuf, qty: "4", price: "15" }] });
  await order({ est, sup: boucher, status: "cancelled", lines: [{ item: boeuf, qty: "100", price: "15" }] });
  await order({
    est: est2,
    sup: boucher,
    status: "received",
    receivedDate: "2026-12-09",
    lines: [{ item: boeuf, qty: "1", price: "15" }],
  });
});
afterAll(async () => {
  await pool.end();
});

describe("Tableau de bord des achats", () => {
  it("semaine, semaine d'avant, mois et même mois N-1 d'après les réceptions (frais compris, quantités livrées)", async () => {
    const d = await purchaseDashboard(A.ctx, [est], TODAY);
    expect(d.firstReception).toBe("2025-11-20");
    // 18 kg × 2 + 2 × 15 + 12,50 de livraison
    expect([d.week.value, d.week.status]).toEqual(["78.50", "real_unvalidated"]);
    expect(d.previousWeek.value).toBe("150.00");
    expect(d.month.value).toBe("228.50");
    expect(d.monthLastYear.value).toBe("100.00");
    expect(d.weekLastYear.value).toBe("0.00"); // 08 au 14/12/2025 : ALTAIR recevait déjà, rien reçu
    expect(d.year.value).toBe("228.50");
    expect([d.yearLastYear.value, d.yearLastYear.status]).toEqual([null, "missing"]); // 1er janvier 2025 non couvert
    expect(d.pending).toMatchObject({ count: 1, unpriced: 0 });
    expect(d.pending.ht.toFixed()).toBe("60.00");
    expect(
      d.bySupplier.map((r) => [r.label, r.ht.toFixed(), r.previous?.toFixed(), r.change?.toFixed(1) ?? null]),
    ).toEqual([
      ["Boucherie Test", "150.00", "0.00", null],
      ["Primeur Test", "78.50", "100.00", "-21.5"],
    ]);
    expect(d.byFamily.map((r) => [r.label, r.ht.toFixed()])).toEqual([
      ["Viandes", "180.00"],
      ["Légumes", "36.00"],
    ]);
    expect(d.top.map((t) => [t.name, t.ht.toFixed(), t.quantity?.toString(), t.change?.toFixed(1) ?? null])).toEqual([
      ["Paleron", "180.00", "12", null],
      ["Tomate ronde", "36.00", "18", "-64.0"],
    ]);
    expect(d.months.at(-1)!.ht!.toFixed()).toBe("228.50");
    expect(d.months[0]!.ht!.toFixed()).toBe("0.00"); // janvier 2026 : ALTAIR recevait déjà, rien reçu
  });

  it("groupe : additionne les établissements choisis", async () => {
    expect((await purchaseDashboard(A.ctx, [est, est2], TODAY)).month.value).toBe("243.50");
  });

  // C03-237 : le second restaurant n'utilise ALTAIR que depuis le 9/12, le groupe paraissait dépenser beaucoup plus que l'an dernier.
  it("groupe : pas de comparaison tant qu'un établissement n'y était pas", async () => {
    const d = await purchaseDashboard(A.ctx, [est, est2], TODAY);
    expect([d.monthLastYear.value, d.monthLastYear.status, d.previousWeek.value]).toEqual([null, "missing", null]);
    expect(d.month.warnings[0]).toMatch(/que depuis le 09\/12\/2026/);
    expect(d.month.reliability).toBe("low");
    expect(d.bySupplier.every((r) => r.previous === null)).toBe(true);
  });

  it("sans réception : « Donnée manquante », jamais 0 ; N-1 non couvert : manquant", async () => {
    const d = await purchaseDashboard(A.ctx, [est2], TODAY);
    expect(d.firstReception).toBe("2026-12-09");
    expect([d.previousWeek.value, d.previousWeek.status]).toEqual([null, "missing"]);
    expect(d.monthLastYear.value).toBeNull();
    expect(d.bySupplier.every((r) => r.previous === null)).toBe(true);
    expect(d.week.warnings[0]).toMatch(/Période incomplète/);
    expect(d.months[0]!.ht).toBeNull();
    const co = await createCompany(A.ctx, { legalName: "Vide SAS" });
    const empty = (await createEstablishment(A.ctx, { companyId: co.id, name: "Vide" })).id;
    const e = await purchaseDashboard(A.ctx, [empty], TODAY);
    expect([e.week.value, e.week.status, e.month.value]).toEqual([null, "missing", null]);
  });

  it("isolé par organisation et réservé au droit de voir les achats", async () => {
    await expect(purchaseDashboard(B.ctx, [est], TODAY)).rejects.toBeInstanceOf(PermissionDeniedError);
    expect((await purchaseDashboard(B.ctx, [estB], TODAY)).firstReception).toBeNull();
    await expect(
      purchaseDashboard({ ...A.ctx, role: "module", permissions: new Set() }, [est], TODAY),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("C10-032 : un mois passé compte dans l'historique et l'année, jamais dans le détail du mois en cours", async () => {
    const d = await purchaseDashboard(A.ctx, [est], "2026-01-10");
    const nov = d.months.find((m) => m.period.from === "2025-11-01");
    const dec = d.months.find((m) => m.period.from === "2025-12-01");
    expect([nov?.ht?.toFixed(), dec?.ht?.toFixed()]).toEqual(["20.00", "100.00"]);
    expect([d.bySupplier, d.byFamily, d.top]).toEqual([[], [], []]);
    expect(d.month.value).toBe("0.00");
  });
});
