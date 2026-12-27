import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { D, addDays } from "@/lib/finance";
import { parisDate } from "@/lib/team/clock";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createOrder, saveOrderDraft, sendOrder } from "@/lib/services/purchasing/orders";
import { getOrder } from "@/lib/services/purchasing/orders-lecture";
import { receiveOrder, receptionCountedOn } from "@/lib/services/purchasing/orders-reception";
import { cancelLoss, recordLoss } from "@/lib/services/purchasing/stocks-pertes";
import { countCovering, stockMovementsUnchecked } from "@/lib/services/purchasing/stocks-mouvements";
import { createProduct } from "@/lib/services/purchasing/products";
import { stockLevels } from "@/lib/services/purchasing/stocks-niveaux";
import { createInventory, saveInventoryCounts, validateInventory } from "@/lib/services/purchasing/stock";
import { cancelTransfer, createTransfer } from "@/lib/services/purchasing/stock-transfers";
import { pool } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

// Chantier appli Commande, tour 34 : livraisons, pertes, transferts et comptages enchaînés comme en service, comparés à un
// calcul indépendant tenu par le test. Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>;
let P: string, L: string, sup: string, beurre: string, absent: string;
const J = (n: number) => addDays(parisDate(new Date()), n);

const receive = async (date: string, quantity: string, itemId = beurre, est = P) => {
  const id = (await createOrder(A.ctx, { establishmentId: est, supplierId: sup, expectedDate: date })).id;
  await saveOrderDraft(A.ctx, id, {
    expectedDate: date,
    lines: [{ itemId, amount: quantity === "0" ? "1" : quantity, unitPriceHt: "2" }],
  });
  await sendOrder(A.ctx, id);
  const o = (await getOrder(A.ctx, id))!;
  await receiveOrder(A.ctx, id, {
    receivedDate: date,
    lines: o.lines.map((l) => ({
      lineId: l.line.id,
      receivedQuantity: quantity,
      receivedUnitPriceHt: "2",
    })),
  });
  return id;
};
const lose = (lossDate: string, quantity: string) =>
  recordLoss(A.ctx, { establishmentId: P, itemId: beurre, lossDate, quantity, unit: "kg", reason: "casse" });
const move = (from: string, to: string, transferDate: string, quantity: string) =>
  createTransfer(A.ctx, {
    fromEstablishmentId: from,
    toEstablishmentId: to,
    transferDate,
    lines: [{ itemId: beurre, quantity, unit: "kg" }],
  });
const count = async (est: string, countDate: string, quantity: string) => {
  const id = (await createInventory(A.ctx, { establishmentId: est, countDate })).id;
  await saveInventoryCounts(A.ctx, id, [{ itemId: beurre, quantity }]);
  await validateInventory(A.ctx, id);
};
const row = async (est: string, itemId = beurre) =>
  (await stockLevels(A.ctx, est, { asOf: J(0) })).find((r) => r.item.id === itemId)!;
/** Le stock, et la somme des lignes montrées sur la fiche du produit : les deux doivent tomber juste. */
const check = async (est: string, expected: string) => {
  const r = await row(est);
  expect(r.quantity!.toString()).toBe(expected);
  const shown = r.baseline!.quantity.plus(r.purchased).plus(r.transferredIn).minus(r.transferredOut).minus(r.lost);
  expect(shown.toString()).toBe(expected);
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Justesse");
  const co = await createCompany(A.ctx, { legalName: "Justesse SAS" });
  P = (await createEstablishment(A.ctx, { companyId: co.id, name: "Justesse Paris" })).id;
  L = (await createEstablishment(A.ctx, { companyId: co.id, name: "Justesse Lyon" })).id;
  sup = (await createSupplier(A.ctx, { name: "Crèmerie Test" })).id;
  beurre = (await createProduct(A.ctx, { name: "Beurre", unit: "kg", category: "food", catalogPriceHt: "2" })).id;
  absent = (await createProduct(A.ctx, { name: "Safran", unit: "kg", category: "food", catalogPriceHt: "2" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("stock après une suite de mouvements", () => {
  it("livraison, perte, annulation, transfert, annulation, comptage : juste à chaque étape", async () => {
    await receive(J(-9), "10");
    await receive(J(-9), "1", beurre, L); // sans prix connu à cette date, un comptage est refusé
    await count(P, J(-8), "10");
    await count(L, J(-8), "0");
    await receive(J(-7), "4.35");
    await check(P, "14.35");
    const wrong = await lose(J(-6), "1.1");
    await lose(J(-6), "0.2");
    await check(P, "13.05");
    expect(await cancelLoss(A.ctx, wrong.id, "erreur de saisie")).toEqual({ countedOn: null });
    await check(P, "14.15");
    const t = await move(P, L, J(-5), "3.05");
    await move(P, L, J(-5), "1");
    await check(P, "10.1");
    await check(L, "4.05");
    expect(await cancelTransfer(A.ctx, t.id, "pas parti")).toEqual({ counted: [] });
    await check(P, "13.15");
    await check(L, "1");
    const back = await move(L, P, J(-4), "0.5");
    const late = await lose(J(-4), "0.1");
    await check(P, "13.55");
    await count(P, J(-3), "12");
    await check(P, "12");
    // Comptés depuis à Paris : les annuler ne change plus son stock, et c'est dit (C03-313).
    expect(await cancelLoss(A.ctx, late.id, "doublon")).toEqual({ countedOn: J(-3) });
    expect(await cancelTransfer(A.ctx, back.id, "doublon")).toEqual({ counted: ["Justesse Paris"] });
    await check(P, "12");
    await lose(J(-2), "0.75");
    await receive(J(-1), "2");
    await check(P, "13.25");
    await check(L, "1");
  });

  it("pertes additionnées par la base : motifs, bornes, annulées et dernier jour (C10-066)", async () => {
    const perte = (lossDate: string, quantity: string, reason: "vol" | "casse" | "offert") =>
      recordLoss(A.ctx, { establishmentId: L, itemId: absent, lossDate, quantity, unit: "kg", reason });
    await perte(J(-20), "5", "offert"); // jour de départ, exclu des quantités
    await perte(J(-19), "0.1", "casse");
    await perte(J(-19), "0.2", "casse");
    await perte(J(-18), "0.0004", "vol");
    await cancelLoss(A.ctx, (await perte(J(-17), "9", "offert")).id, "erreur de saisie");
    await perte(J(-12), "7", "offert"); // après la fin
    const lu = (depuis: string | null, au: string) => stockMovementsUnchecked(A.ctx, L, depuis, au);
    const m = await lu(J(-20), J(-15));
    expect(m.lost.get(absent)!.toString()).toBe("0.3004");
    expect([...m.lossReasons.get(absent)!].sort()).toEqual(["casse", "vol"]);
    expect(m.last.get(absent)).toBe(J(-18));
    expect((await lu(null, J(-20))).lost.get(absent)!.toString()).toBe("5");
    // Aucune perte dans la période : rien de compté, mais le dernier mouvement est connu.
    const vide = await lu(J(-18), J(-15));
    expect(vide.lost.has(absent) || vide.lossReasons.has(absent)).toBe(false);
    expect(vide.last.get(absent)).toBe(J(-18));
  });

  it("jour déjà compté : le stock ne bouge pas, et c'est dit", async () => {
    const before = (await row(P)).quantity!;
    const loss = await lose(J(-3), "1");
    expect(loss.countedOn).toBe(J(-3));
    const po = await receive(J(-3), "5");
    expect(await receptionCountedOn(A.ctx, po)).toBe(J(-3));
    expect((await row(P)).quantity!.eq(before)).toBe(true);
    // Après le comptage : rien à signaler, le stock bouge.
    const later = await lose(J(-2), "1");
    expect(later.countedOn).toBeNull();
    expect((await row(P)).quantity!.eq(before.minus(new D(1)))).toBe(true);
    expect(await countCovering(A.ctx, L, J(-3))).toBeNull(); // l'inventaire d'un établissement n'en couvre pas un autre
  });

  it("produit commandé mais jamais livré (reçu 0) : stock inconnu, pas une rupture", async () => {
    await receive(J(-1), "0", absent);
    const r = await row(P, absent);
    expect([r.quantity, r.status, r.lastInflow, r.lastMovement]).toEqual([null, "inconnu", null, null]);
  });
});
