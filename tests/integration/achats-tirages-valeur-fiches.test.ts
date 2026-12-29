import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createInventory, saveInventoryCounts, validateInventory } from "@/lib/services/purchasing/stock";
import { createProduct } from "@/lib/services/purchasing/products";
import { createOrder, saveOrderDraft, sendOrder } from "@/lib/services/purchasing/orders";
import { getOrder } from "@/lib/services/purchasing/orders-lecture";
import { receiveOrder } from "@/lib/services/purchasing/orders-reception";
import { recordLoss } from "@/lib/services/purchasing/stocks-pertes";
import { stockLevels } from "@/lib/services/purchasing/stocks-niveaux";
import { setValuationMethod } from "@/lib/services/purchasing/valuation";
import { getRecipe } from "@/lib/services/purchasing/recipes-lecture";
import { saveRecipe } from "@/lib/services/purchasing/recipes";
import { pool } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

/**
 * Audit 360° Achats, tour 43 : valeur du stock (dernier prix, CUMP, FIFO) et coût des fiches techniques, tirés au hasard (graine
 * fixe) et recalculés ici en fractions d'entiers, sans reprendre une ligne du code.
 */
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, sup: string;
let seed = 4343;
const rnd = (n: number) => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return Math.floor((seed / 2147483648) * n);
};
type F = readonly [bigint, bigint];
const f = (n: number | bigint, d: number | bigint = 1): F => [BigInt(n), BigInt(d)];
const add = (a: F, b: F): F => [a[0] * b[1] + b[0] * a[1], a[1] * b[1]];
const mul = (a: F, b: F): F => [a[0] * b[0], a[1] * b[1]];
const div = (a: F, b: F): F => [a[0] * b[1], a[1] * b[0]];
/** Euros à deux décimales, demi vers le haut. */
const euros = ([n, d]: F) => {
  const c = (n * 200n + d) / (2n * d);
  return `${c / 100n}.${String(c % 100n).padStart(2, "0")}`;
};
const milli = (n: number) => `${Math.floor(n / 1000)}.${String(n % 1000).padStart(3, "0")}`;
const TODAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
const ago = (n: number) => {
  const d = new Date(`${TODAY}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tirages valeur");
  const co = await createCompany(A.ctx, { legalName: "Valeur SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Cuisine Valeur" })).id;
  sup = (await createSupplier(A.ctx, { name: "Marché Test" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("valeur du stock recalculée à part", () => {
  it("20 produits : inventaire, factures, commandes reçues et pertes, dans les trois méthodes", async () => {
    // Quantités en millièmes, prix en millièmes d'euro. Une entrée par jour au plus : l'ordre FIFO ne dépend que de la date.
    const items: { id: string; name: string; lots: { q: number; p: number }[]; out: number }[] = [];
    for (let k = 0; k < 20; k++) {
      const name = `Produit tiré ${k}`;
      items.push({
        id: (await createProduct(A.ctx, { name, unit: "kg", category: "food" })).id,
        name,
        lots: [],
        out: 0,
      });
    }
    let n = 0;
    const invoice = (day: number, picked: { name: string; q: number; p: number }[]) =>
      createInvoice(A.ctx, {
        establishmentId: est,
        supplierId: sup,
        invoiceNumber: `T-${++n}`,
        invoiceDate: ago(day),
        lines: picked.map((x) => ({
          label: x.name,
          category: "food" as const,
          quantity: milli(x.q),
          unit: "kg" as const,
          unitPriceHt: milli(x.p),
          vatRate: "5,5",
          trackPrice: true,
        })),
      });
    const some = () =>
      items.filter(() => rnd(3) > 0).map((it) => ({ it, name: it.name, q: 100 + rnd(30_000), p: 200 + rnd(40_000) }));
    // Stock de départ : prix connu par une facture d'avant l'inventaire.
    const first = items.map((it) => ({ it, name: it.name, q: 1000, p: 200 + rnd(40_000) }));
    await invoice(40, first);
    const inv = (await createInventory(A.ctx, { establishmentId: est, countDate: ago(39) })).id;
    const counts = first.map((x) => ({ ...x, q: rnd(5) ? 500 + rnd(20_000) : 0 }));
    await saveInventoryCounts(
      A.ctx,
      inv,
      counts.map((c) => ({ itemId: c.it.id, quantity: milli(c.q) })),
    );
    await validateInventory(A.ctx, inv);
    for (const c of counts) c.it.lots.push({ q: c.q, p: c.p });
    for (const day of [30, 24, 18, 12]) {
      const picked = some();
      await invoice(day, picked);
      for (const x of picked) x.it.lots.push({ q: x.q, p: x.p });
      const ordered = some();
      const o = await createOrder(A.ctx, { establishmentId: est, supplierId: sup, expectedDate: ago(day - 3) });
      await saveOrderDraft(A.ctx, o.id, {
        expectedDate: ago(day - 3),
        lines: ordered.map((x) => ({ itemId: x.it.id, amount: milli(x.q), unitPriceHt: milli(x.p + 10) })),
      });
      await sendOrder(A.ctx, o.id);
      const saved = (await getOrder(A.ctx, o.id))!;
      await receiveOrder(A.ctx, o.id, {
        receivedDate: ago(day - 3),
        lines: saved.lines.map((l) => {
          const x = ordered.find((y) => y.it.id === l.line.itemId)!;
          return { lineId: l.line.id, receivedQuantity: milli(x.q), receivedUnitPriceHt: milli(x.p) };
        }),
      });
      for (const x of ordered) x.it.lots.push({ q: x.q, p: x.p });
    }
    for (const it of items) {
      const stock = it.lots.reduce((s, l) => s + l.q, 0);
      const out = rnd(6) === 0 ? stock : rnd(stock);
      if (!out) continue;
      it.out = out;
      await recordLoss(A.ctx, {
        establishmentId: est,
        itemId: it.id,
        lossDate: ago(2),
        quantity: milli(out),
        unit: "kg",
        reason: "autre",
      });
    }
    const million = 1_000_000;
    const expected = {
      dernier_prix: (it: (typeof items)[number], left: number) => f(BigInt(left) * BigInt(it.lots.at(-1)!.p), million),
      cump: (it: (typeof items)[number], left: number) => {
        const q = it.lots.reduce((s, l) => s + l.q, 0);
        const v = it.lots.reduce((s, l) => s + BigInt(l.q) * BigInt(l.p), 0n);
        return q ? mul(f(left), div(f(v, million), f(q))) : f(0);
      },
      fifo: (it: (typeof items)[number], left: number) => {
        let rest = left;
        let v = 0n;
        for (const l of [...it.lots].reverse()) {
          const take = Math.min(rest, l.q);
          v += BigInt(take) * BigInt(l.p);
          rest -= take;
        }
        return f(v, million);
      },
    };
    for (const method of ["dernier_prix", "cump", "fifo"] as const) {
      await setValuationMethod(A.ctx, method);
      const rows = new Map((await stockLevels(A.ctx, est, { asOf: TODAY })).map((r) => [r.item.id, r]));
      const got = items.map((it) => [
        it.name,
        rows.get(it.id)!.quantity!.toFixed(3),
        rows.get(it.id)!.value!.toFixed(),
      ]);
      const want = items.map((it) => {
        const left = it.lots.reduce((s, l) => s + l.q, 0) - it.out;
        return [it.name, milli(left), euros(expected[method](it, left))];
      });
      expect(got, method).toEqual(want);
    }
  }, 120_000);
});

describe("coût des fiches techniques recalculé à part", () => {
  it("30 plats : unités mélangées, pertes de préparation et préparations dans des préparations", async () => {
    const goods = [
      {
        unit: "kg",
        doses: [
          ["kg", 1],
          ["g", 1000],
        ],
      },
      {
        unit: "L",
        doses: [
          ["L", 1],
          ["cl", 100],
          ["ml", 1000],
        ],
      },
      { unit: "pièce", doses: [["pièce", 1]] },
    ] as const;
    const items: { id: string; price: F; doses: readonly (readonly [string, number])[] }[] = [];
    for (let k = 0; k < 12; k++) {
      const g = goods[k % 3]!;
      const p = 50 + rnd(30_000);
      const it = await createProduct(A.ctx, {
        name: `Ingrédient tiré ${k}`,
        unit: g.unit,
        category: "food",
        catalogPriceHt: milli(p),
      });
      items.push({ id: it.id, price: f(p, 1000), doses: g.doses });
    }
    type Made = { id: string; cost: F; portions: number; yieldMilli: number | null; level: number };
    const made: Made[] = [];
    for (let k = 0; k < 30; k++) {
      const portions = 1 + rnd(12);
      const isPrep = k < 14;
      const yieldMilli = isPrep && rnd(2) ? 500 + rnd(5000) : null;
      let cost = f(0);
      let level = 1;
      const lines: { itemId?: string; subRecipeId?: string; quantity: string; unit: string; wastePct?: string }[] = [];
      const waste = () => (rnd(2) ? rnd(600) : 0);
      const gross = (q: F, w: number) => mul(q, f(1000, 1000 - w));
      for (const it of items.filter(() => rnd(4) === 0).slice(0, 5)) {
        const [unit, per] = it.doses[rnd(it.doses.length)]!;
        const q = 1 + rnd(per === 1 ? 4000 : 400_000);
        const w = waste();
        cost = add(cost, mul(gross(f(q, 1000 * per), w), it.price));
        lines.push({
          itemId: it.id,
          quantity: milli(q),
          unit,
          ...(w ? { wastePct: `${Math.floor(w / 10)}.${w % 10}` } : {}),
        });
      }
      const subs = made.filter((m) => m.level < 4 && made.indexOf(m) < 14 && rnd(5) === 0).slice(0, 2);
      for (const s of subs) {
        const w = waste();
        const q = 1 + rnd(3000);
        const byYield = s.yieldMilli !== null && rnd(2) === 1;
        const unitCost = byYield ? div(s.cost, f(s.yieldMilli!, 1000)) : div(s.cost, f(s.portions));
        cost = add(cost, mul(gross(f(q, 1000), w), unitCost));
        level = Math.max(level, s.level + 1);
        lines.push({
          subRecipeId: s.id,
          quantity: milli(q),
          unit: byYield ? "kg" : "portion",
          ...(w ? { wastePct: `${Math.floor(w / 10)}.${w % 10}` } : {}),
        });
      }
      if (!lines.length) {
        cost = items[0]!.price;
        lines.push({ itemId: items[0]!.id, quantity: "1", unit: "kg" });
      }
      const ttc = 500 + rnd(4000);
      const r = await saveRecipe(A.ctx, null, {
        name: `Plat tiré ${k}`,
        course: isPrep ? "preparation" : "plat",
        portions: String(portions),
        ...(yieldMilli ? { yieldQuantity: milli(yieldMilli), yieldUnit: "kg" } : {}),
        ...(isPrep
          ? {}
          : { sellingPriceTtc: `${Math.floor(ttc / 100)}.${String(ttc % 100).padStart(2, "0")}`, vatRate: "0.10" }),
        lines,
      });
      made.push({ id: r.id, cost, portions, yieldMilli, level });
      const got = (await getRecipe(A.ctx, r.id))!.cost;
      expect([k, got.totalCost!.round().toFixed(), got.costPerPortion!.round().toFixed()]).toEqual([
        k,
        euros(cost),
        euros(div(cost, f(portions))),
      ]);
      if (!isPrep) {
        // Food cost : coût par portion ÷ prix de vente HT (TTC ÷ 1,10), à un dixième de point.
        const pct = div(div(cost, f(portions)), div(f(ttc, 100), f(110, 100)));
        expect(
          Math.abs(Number(got.foodCostPct) - (Number((pct[0] * 1_000_000n) / pct[1]) / 1_000_000) * 100),
        ).toBeLessThan(0.051);
      }
    }
    expect(Math.max(...made.map((m) => m.level))).toBeGreaterThanOrEqual(3);
  }, 120_000);
});
