import { afterAll, beforeAll, expect, it } from "vitest";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { importSalesFile } from "@/lib/services/finance/sales";
import { createProduct } from "@/lib/services/purchasing/products";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { saveRecipe } from "@/lib/services/purchasing/recipes";
import { setProductMapping } from "@/lib/services/purchasing/sales-recipes";
import { createInventory, saveInventoryCounts, validateInventory } from "@/lib/services/purchasing/stock";
import { recordLoss } from "@/lib/services/purchasing/stocks-pertes";
import { theoreticalGap } from "@/lib/services/purchasing/theoretical-stock";
import { setValuationMethod } from "@/lib/services/purchasing/valuation";
import { pool } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

/**
 * Audit 360° Achats, tour 44 : écart entre ce que les ventes auraient dû consommer et ce qui est sorti du stock. Fiches, ventes,
 * factures, pertes et comptages tirés au hasard (graine fixe), recalculés ici en fractions d'entiers sans reprendre le code.
 */
let A: Awaited<ReturnType<typeof makeTenant>>, est: string, sup: string;
let seed = 4444;
const rnd = (n: number) => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return Math.floor((seed / 2147483648) * n);
};
type F = readonly [bigint, bigint];
const f = (n: number | bigint, d: number | bigint = 1): F => [BigInt(n), BigInt(d)];
const add = (a: F, b: F): F => [a[0] * b[1] + b[0] * a[1], a[1] * b[1]];
const mul = (a: F, b: F): F => [a[0] * b[0], a[1] * b[1]];
const neg = (a: F): F => [-a[0], a[1]];
/** Arrondi à `digits` décimales, demi loin de zéro. */
const fixed = ([n, d]: F, digits: number) => {
  const s = 10n ** BigInt(digits);
  const abs = n < 0n ? -n : n;
  const c = (abs * 2n * s + d) / (2n * d);
  const text = `${c / s}.${String(c % s).padStart(digits, "0")}`;
  return n < 0n && c > 0n ? `-${text}` : text;
};
const milli = (n: number) => `${Math.floor(n / 1000)}.${String(n % 1000).padStart(3, "0")}`;
const DAYS = ["2026-11-03", "2026-11-05", "2026-11-09", "2026-11-14"];

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tirages ecart");
  const co = await createCompany(A.ctx, { legalName: "Ecart SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Cuisine Ecart" })).id;
  sup = (await createSupplier(A.ctx, { name: "Marché Test" })).id;
  await setValuationMethod(A.ctx, "dernier_prix");
});
afterAll(async () => {
  await pool.end();
});

it("12 produits, 10 plats vendus : consommé, perdu, attendu et inexpliqué, au gramme et au centime", async () => {
  const items: {
    id: string;
    name: string;
    price: number;
    opening: number;
    bought: number;
    lost: number;
    closing: number;
    due: F;
  }[] = [];
  for (let k = 0; k < 12; k++) {
    const name = `Denrée tirée ${k}`;
    const { id } = await createProduct(A.ctx, { name, unit: "kg", category: "food" });
    items.push({ id, name, price: 0, opening: 5000 + rnd(40_000), bought: 0, lost: 0, closing: 0, due: f(0) });
  }
  const invoice = async (invoiceDate: string, picked: typeof items, stock: boolean) => {
    const lines = picked.map((it) => {
      const q = 1000 + rnd(20_000);
      it.price = 500 + rnd(30_000);
      if (stock) it.bought += q;
      return {
        label: it.name,
        category: "food" as const,
        quantity: milli(q),
        unit: "kg" as const,
        unitPriceHt: milli(it.price),
        vatRate: "5,5",
        trackPrice: true,
      };
    });
    await createInvoice(A.ctx, {
      establishmentId: est,
      supplierId: sup,
      invoiceNumber: invoiceDate,
      invoiceDate,
      lines,
    });
  };
  const count = async (countDate: string, pick: (it: (typeof items)[number]) => number) => {
    const { id } = await createInventory(A.ctx, { establishmentId: est, countDate });
    await saveInventoryCounts(
      A.ctx,
      id,
      items.map((it) => ({ itemId: it.id, quantity: milli(pick(it)) })),
    );
    await validateInventory(A.ctx, id);
    return id;
  };

  await invoice("2026-10-20", items, false);
  const opening = await count("2026-10-31", (it) => it.opening);

  // Fiches : doses en grammes ou en kilos, pertes de préparation, une préparation dans certains plats.
  const dose = () => {
    const w = rnd(2) ? rnd(400) : 0;
    const q = 5 + rnd(400);
    return {
      need: mul(f(q, 1000), f(1000, 1000 - w)),
      fields: {
        ...(rnd(2) ? { quantity: String(q), unit: "g" } : { quantity: milli(q), unit: "kg" }),
        ...(w ? { wastePct: `${Math.floor(w / 10)}.${w % 10}` } : {}),
      },
    };
  };
  const recipe = async (name: string, course: string, sub: { id: string; needs: Map<number, F> } | null) => {
    const portions = 1 + rnd(8);
    const needs = new Map<number, F>();
    const plus = (k: number, q: F) => needs.set(k, add(needs.get(k) ?? f(0), mul(q, f(1, portions))));
    const lines: Record<string, string>[] = [];
    items.forEach((it, k) => {
      if (rnd(4) && !(k === 0 && !sub)) return;
      const d = dose();
      plus(k, d.need);
      lines.push({ itemId: it.id, ...d.fields });
    });
    if (sub) {
      const n = 1 + rnd(3);
      for (const [k, q] of sub.needs) plus(k, mul(q, f(n)));
      lines.push({ subRecipeId: sub.id, quantity: String(n), unit: "portion" });
    }
    const { id } = await saveRecipe(A.ctx, null, { name, course, portions: String(portions), lines } as never);
    return { id, needs };
  };
  const base = await recipe("Fond tiré", "preparation", null);
  const file = ["type_ligne;date;heure;reference;ligne;produit;quantite;montant_ttc;taux_tva"];
  for (let k = 0; k < 10; k++) {
    const dish = await recipe(`Plat tiré ${k}`, "plat", rnd(2) ? base : null);
    const perSale = [500, 1000, 2000][rnd(3)]!;
    let sold = 0;
    for (const [i, day] of DAYS.entries()) {
      const n = rnd(20);
      if (!n) continue;
      sold += n;
      file.push(`article;${day};12:00;T-${i};${k + 1};Plat tiré ${k};${n};${n * 11},00;10`);
    }
    await setProductMapping(A.ctx, { label: `Plat tiré ${k}`, recipeId: dish.id, portionsPerSale: milli(perSale) });
    for (const [i, q] of dish.needs) items[i]!.due = add(items[i]!.due, mul(q, f(sold * perSale, 1000)));
  }
  const imported = await importSalesFile(A.ctx, {
    establishmentId: est,
    fileName: "ventes.csv",
    content: `${file.join("\n")}\n`,
    today: "2026-11-20",
    format: "v2",
  });
  if (!imported.ok) throw new Error(JSON.stringify(imported.errors));

  await invoice(
    "2026-11-04",
    items.filter(() => rnd(3) > 0),
    true,
  );
  await invoice(
    "2026-11-10",
    items.filter(() => rnd(3) > 0),
    true,
  );
  for (const it of items.filter(() => rnd(2))) {
    it.lost = 1 + rnd(3000);
    await recordLoss(A.ctx, {
      establishmentId: est,
      itemId: it.id,
      lossDate: "2026-11-12",
      quantity: milli(it.lost),
      unit: "kg",
      reason: "autre",
    } as never);
  }
  for (const it of items) it.closing = rnd(it.opening + it.bought - it.lost);
  const closing = await count("2026-11-15", (it) => it.closing);

  const gap = await theoreticalGap(A.ctx, opening, closing);
  const got = new Map(gap.rows.map((r) => [r.item.id, r]));
  let total = 0n;
  for (const it of items) {
    const r = got.get(it.id)!;
    const actual = f(it.opening + it.bought - it.closing, 1000);
    const left = add(add(actual, neg(f(it.lost, 1000))), neg(it.due));
    const worth = (q: F) => fixed(mul(q, f(it.price, 1000)), 2);
    expect([it.name, r.actual.toFixed(3), r.lost.toFixed(3)]).toEqual([it.name, fixed(actual, 3), milli(it.lost)]);
    if (!r.covered) continue;
    expect([it.name, r.theoretical!.toFixed(6), r.unexplained!.toFixed(6)]).toEqual([
      it.name,
      fixed(it.due, 6),
      fixed(left, 6),
    ]);
    expect([
      it.name,
      r.values.actual!.toFixed(),
      r.values.theoretical!.toFixed(),
      r.values.unexplained!.toFixed(),
    ]).toEqual([it.name, worth(actual), worth(it.due), worth(left)]);
    total += BigInt(worth(left).replace(".", ""));
  }
  expect(gap.rows.filter((r) => r.covered).length).toBeGreaterThan(8);
  expect(BigInt(gap.figures.unexplained.value!.replace(".", ""))).toBe(total);
}, 120_000);
