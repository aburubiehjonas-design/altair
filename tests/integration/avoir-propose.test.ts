import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { D } from "@/lib/finance";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct } from "@/lib/services/purchasing/products";
import { createOrder, saveOrderDraft, sendOrder } from "@/lib/services/purchasing/orders";
import { getOrder } from "@/lib/services/purchasing/orders-lecture";
import { receiveOrder } from "@/lib/services/purchasing/orders-reception";
import { savePurchaseControl } from "@/lib/services/purchasing/purchase-settings";
import { claimsNotBilled, suggestionsFromOrder } from "@/lib/services/finance/credit-requests-propositions";
import { createCreditRequest } from "@/lib/services/finance/credit-requests";
import { getCreditRequest } from "@/lib/services/finance/credit-requests-lecture";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

// Audit 360° Achats, tour 20 : le montant proposé dans une demande d'avoir est exactement ce qui a été payé en trop.
// Données fictives, facture Pennylane simulée.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string,
  n = 0;
const T = todayParis();

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Avoir proposé");
  const co = await createCompany(A.ctx, { legalName: "Avoir proposé SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot" })).id;
});
afterAll(async () => {
  await pool.end();
});

/** Facture Pennylane simulée du fournisseur. */
async function invoice(name: string, product: string, billed: { quantity: string; price: string }) {
  const lineHt = new D(billed.quantity).times(billed.price).toFixed(2);
  await db.insert(schema.pennylaneRecords).values({
    organizationId: A.ctx.organizationId,
    establishmentId: est,
    kind: "supplier_invoice",
    externalId: `avoir-${n}`,
    number: `PF-${n}`,
    date: T,
    amount: lineHt,
    thirdParty: name.toUpperCase(),
    lines: [{ label: product, quantity: billed.quantity, unit: "kg", unitPriceHt: billed.price, lineHt }],
    raw: {},
  } as never);
}

/** Une commande d'un nouveau fournisseur, reçue puis facturée dans Pennylane. */
async function delivered(o: {
  product: string;
  ordered: string;
  price: string;
  received: string;
  notedPrice?: string;
  billed?: { quantity: string; price: string };
}) {
  n += 1;
  const name = `Fournisseur Fictif ${"ABCDEFGH"[n]}`;
  const sup = (await createSupplier(A.ctx, { name })).id;
  const item = (await createProduct(A.ctx, { name: o.product, unit: "kg", category: "food" })).id;
  const { id } = await createOrder(A.ctx, { establishmentId: est, supplierId: sup, expectedDate: T });
  await saveOrderDraft(A.ctx, id, {
    expectedDate: T,
    lines: [{ itemId: item, amount: o.ordered, unitPriceHt: o.price }],
  });
  await sendOrder(A.ctx, id);
  const line = (await getOrder(A.ctx, id))!.lines[0]!.line.id;
  await receiveOrder(A.ctx, id, {
    receivedDate: T,
    lines: [{ lineId: line, receivedQuantity: o.received, receivedUnitPriceHt: o.notedPrice ?? o.price }],
  });
  if (o.billed) await invoice(name, o.product, o.billed);
  const s = (await suggestionsFromOrder(A.ctx, id))!;
  const total = s.suggestions.reduce((t, x) => t.plus(new D(x.quantity).times(x.unitPriceHt)), new D(0));
  return {
    id,
    sup,
    item,
    name,
    rows: s.suggestions.map((x) => [x.reason, x.quantity, x.unitPriceHt]),
    total: total.toFixed(2),
    s,
  };
}

describe("Montant proposé pour une demande d'avoir", () => {
  it("quantité et prix en trop sur la même ligne : total = facturé − dû, jamais compté deux fois (C03-178)", async () => {
    // Facturé 12 × 2,50 = 30,00 € ; dû 10 × 2,00 = 20,00 €. L'ancien calcul réclamait 11,00 €.
    const r = await delivered({
      product: "Courgette",
      ordered: "10",
      price: "2",
      received: "10",
      billed: { quantity: "12", price: "2.5" },
    });
    expect(r.rows).toEqual([
      ["erreur_prix", "10", "0.5"],
      ["erreur_quantite", "2", "2.5"],
    ]);
    expect(r.total).toBe("10.00");
  });

  it("manquant : réclamé tant que la facture est inconnue, plus du tout si elle ne le compte pas (C03-176)", async () => {
    const before = await delivered({ product: "Aubergine", ordered: "10", price: "3", received: "7" });
    expect(before.rows).toEqual([["manquant", "3", "3"]]);
    const after = await delivered({
      product: "Poireau",
      ordered: "10",
      price: "3",
      received: "7",
      billed: { quantity: "7", price: "3" },
    });
    expect([after.rows, after.s.notBilled]).toEqual([[], ["Poireau (3 kg)"]]);
  });

  it("prix plus haut noté à la réception mais facturé au prix commandé : rien à réclamer (C03-177)", async () => {
    const r = await delivered({
      product: "Fenouil",
      ordered: "10",
      price: "2",
      received: "10",
      notedPrice: "2.4",
      billed: { quantity: "10", price: "2" },
    });
    expect(r.rows).toEqual([]);
  });

  it("écart de prix dans la tolérance réglée : aucune demande proposée, comme dans le contrôle (C03-179)", async () => {
    const [e] = await db.select().from(schema.establishments).where(eq(schema.establishments.id, est));
    await savePurchaseControl(A.ctx, { establishmentId: e!.id, priceTolerancePct: "5" } as never);
    const billed = await delivered({
      product: "Navet",
      ordered: "10",
      price: "2",
      received: "10",
      billed: { quantity: "10", price: "2.05" },
    });
    const noted = await delivered({
      product: "Panais",
      ordered: "10",
      price: "2",
      received: "10",
      notedPrice: "2.05",
    });
    const above = await delivered({
      product: "Radis",
      ordered: "10",
      price: "2",
      received: "10",
      notedPrice: "2.2",
    });
    expect([billed.rows, noted.rows, above.rows]).toEqual([[], [], [["erreur_prix", "10", "0.2"]]]);
  });

  it("demande créée à la réception, facture arrivée ensuite sans le manquant : signalé, avec le montant (C03-182)", async () => {
    const r = await delivered({ product: "Topinambour", ordered: "10", price: "3", received: "7" });
    const line = (label: string, itemId: string | null, reason: string, unitPriceHt: string) => ({
      itemId,
      label,
      unit: "kg",
      reason: reason as "manquant",
      quantity: "3",
      unitPriceHt,
    });
    const claim = async (lines: ReturnType<typeof line>[]) =>
      (
        await createCreditRequest(A.ctx, {
          establishmentId: est,
          supplierId: r.sup,
          requestDate: T,
          purchaseOrderId: r.id,
          lines,
        })
      ).id;
    const only = await claim([line("Topinambour", r.item, "manquant", "3")]);
    const mixed = await claim([line("Topinambour", r.item, "manquant", "3"), line("Cageot cassé", null, "autre", "1")]);
    const check = async (id: string) => {
      const c = await claimsNotBilled(A.ctx, (await getCreditRequest(A.ctx, id))!);
      return c && [c.labels, c.amountHt.toFixed(), c.all];
    };
    expect(await check(only)).toBeNull(); // facture inconnue : la demande reste fondée
    await invoice(r.name, "Topinambour", { quantity: "7", price: "3" });
    expect(await check(only)).toEqual([["Topinambour"], "9.00", true]);
    expect(await check(mixed)).toEqual([["Topinambour"], "9.00", false]);
    // Facturé 9 kg pour 7 livrés : 2 kg restent dus, seul le dernier kilo est sans objet.
    await db.delete(schema.pennylaneRecords).where(eq(schema.pennylaneRecords.number, `PF-${n}`));
    await invoice(r.name, "Topinambour", { quantity: "9", price: "3" });
    expect(await check(only)).toEqual([["Topinambour"], "3.00", false]);
  });
});
