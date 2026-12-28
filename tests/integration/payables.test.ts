import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema, type DB } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct } from "@/lib/services/purchasing/products";
import { createOrder, saveOrderDraft, sendOrder } from "@/lib/services/purchasing/orders";
import { getOrder } from "@/lib/services/purchasing/orders-lecture";
import { receiveOrder } from "@/lib/services/purchasing/orders-reception";
import { isOverdue, overduePayables, payables, setPayDecision } from "@/lib/services/finance/payables";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { addDays } from "@/lib/finance";
import { makeTenant, resetTestDatabase } from "./helpers";

// Finance lot 2 : factures Pennylane fictives posées directement ; ALTAIR ne paie rien et n'écrit rien dans Pennylane.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, ecart: string, ok: string, programmee: string;
const TODAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Payer");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Payer SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Payer Paris" })).id;
  const sup = (await createSupplier(A.ctx, { name: "Marée Durand" })).id;
  const saumon = (
    await createProduct(A.ctx, {
      name: "Saumon frais",
      unit: "kg",
      category: "food",
      defaultSupplierId: sup,
      catalogPriceHt: "20",
    })
  ).id;
  const d = addDays(TODAY, -5);
  const po = (await createOrder(A.ctx, { establishmentId: est, supplierId: sup, expectedDate: d })).id;
  await saveOrderDraft(A.ctx, po, { expectedDate: d, lines: [{ itemId: saumon, amount: "10", unitPriceHt: "20" }] });
  await sendOrder(A.ctx, po);
  const o = (await getOrder(A.ctx, po))!;
  await receiveOrder(A.ctx, po, {
    receivedDate: d,
    lines: o.lines.map((l) => ({
      lineId: l.line.id,
      receivedQuantity: l.line.quantity,
      receivedUnitPriceHt: l.line.unitPriceHt,
    })),
  });
  const base = { organizationId: A.org.id, establishmentId: est, kind: "supplier_invoice", paymentStatus: "unpaid" };
  const rows = await db
    .insert(schema.pennylaneRecords)
    .values([
      // Saumon facturé 21 € au lieu de 20 : écart de 10 € → proposé « Ne pas payer ».
      {
        ...base,
        externalId: "1",
        number: "MD-1",
        thirdParty: "MAREE DURAND",
        date: d,
        dueDate: addDays(TODAY, -2),
        amount: "221.55",
        remaining: "221.55",
        raw: { payment_status: "to_be_paid" },
        lines: [
          {
            label: "Saumon frais",
            reference: null,
            quantity: "10",
            unit: "kg",
            unitPriceHt: "21",
            lineHt: "210",
            vatRate: "5.5",
          },
        ],
      },
      {
        ...base,
        externalId: "2",
        number: "EDF-1",
        thirdParty: "EDF",
        date: addDays(TODAY, -3),
        dueDate: addDays(TODAY, 3),
        amount: "120.00",
        remaining: "120.00",
        raw: { payment_status: "to_be_paid" },
      },
      {
        ...base,
        externalId: "3",
        number: "LOY-1",
        thirdParty: "Foncière",
        date: addDays(TODAY, -3),
        dueDate: addDays(TODAY, 20),
        amount: "900.00",
        remaining: "900.00",
        raw: { payment_status: "payment_scheduled" },
      },
      {
        ...base,
        externalId: "4",
        number: "OLD",
        thirdParty: "EDF",
        date: addDays(TODAY, -40),
        dueDate: addDays(TODAY, -10),
        amount: "80.00",
        remaining: "0.00",
        paymentStatus: "paid",
        raw: { payment_status: "fully_paid" },
      },
    ])
    .returning();
  [ecart, ok, programmee] = [rows[0]!.id, rows[1]!.id, rows[2]!.id];
});
afterAll(async () => {
  await pool.end();
});

/** Nombre de lectures des commandes : le contrôle des factures en fait, pas la liste seule. */
async function lecturesCommandes(f: () => Promise<unknown>) {
  const spy = vi.spyOn(Client.prototype, "query");
  await f();
  const n = spy.mock.calls
    .map(([q]) => (typeof q === "string" ? q : ((q as unknown as { text?: string })?.text ?? "")))
    .filter((t) => t.includes('from "purchase_orders"')).length;
  spy.mockRestore();
  return n;
}

describe("Finance › À payer", () => {
  it("accueil : même liste en retard que « À payer », sans contrôler les commandes si aucune n'est à juger", async () => {
    // Avant, pendant et après les échéances : l'écart reste retenu, EDF passe en retard, le paiement programmé jamais.
    for (const jour of [addDays(TODAY, -5), TODAY, addDays(TODAY, 4), addDays(TODAY, 30)])
      expect(await overduePayables(A.ctx, [est], jour), jour).toEqual(
        (await payables(A.ctx, [est], jour)).filter(isOverdue),
      );
    expect((await overduePayables(A.ctx, [est], addDays(TODAY, 30))).map((p) => p.number)).toEqual(["EDF-1"]);
    // Hors mémoire (C10-130) : le contrôle gardé ne relit rien, on ne verrait plus s'il a été demandé.
    const demande = (jour: string) =>
      lecturesCommandes(() => overduePayables(A.ctx, [est], jour, Object.create(db) as DB));
    expect(await demande(addDays(TODAY, -5))).toBe(0);
    expect(await demande(TODAY)).toBeGreaterThan(0);
    await overduePayables(A.ctx, [est], TODAY);
    expect(await lecturesCommandes(() => overduePayables(A.ctx, [est], TODAY))).toBe(0);
  });

  it("par échéance, écart proposé « Ne pas payer », paiement programmé dans Pennylane affiché ; payé exclu", async () => {
    const list = await payables(A.ctx, [est], TODAY);
    expect(list.map((p) => p.number)).toEqual(["MD-1", "EDF-1", "LOY-1"]);
    const [m, e, l] = list;
    expect([m!.bucket, m!.daysLate, m!.decision, m!.decisionAuto]).toEqual(["retard", 2, "hold", true]);
    expect(m!.decisionReason).toMatch(/Écart de 10,00 €/);
    expect([e!.bucket, e!.decision]).toEqual(["semaine", "pay"]);
    expect([l!.bucket, l!.paymentDetail, l!.onItsWay]).toEqual(["plus_tard", "Paiement programmé", true]);
  });

  it("décision de la direction en un clic, tracée, puis retour à l'automatique ; droits et isolation", async () => {
    await setPayDecision(A.ctx, ecart, "pay", null);
    await setPayDecision(A.ctx, ok, "hold", "  Facture contestée par téléphone  ");
    let list = await payables(A.ctx, [est], TODAY);
    expect(list.find((p) => p.id === ecart)!.decision).toBe("pay");
    expect(list.find((p) => p.id === ok)!).toMatchObject({
      decision: "hold",
      decisionReason: "Facture contestée par téléphone",
      decisionAuto: false,
    });
    const audit = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, ok));
    expect(audit.some((a) => a.action === "pennylane.pay_decision")).toBe(true);
    await setPayDecision(A.ctx, ecart, null, null);
    list = await payables(A.ctx, [est], TODAY);
    expect(list.find((p) => p.id === ecart)!).toMatchObject({ decision: "hold", decisionAuto: true });
    expect(await payables(B.ctx, [est], TODAY)).toEqual([]);
    await expect(setPayDecision(B.ctx, programmee, "pay", null)).rejects.toThrow();
    await expect(
      setPayDecision(
        { ...A.ctx, role: "director", permissions: new Set(["finance.view"] as const) },
        programmee,
        "pay",
        null,
      ),
    ).rejects.toThrow(PermissionDeniedError);
  });
});
