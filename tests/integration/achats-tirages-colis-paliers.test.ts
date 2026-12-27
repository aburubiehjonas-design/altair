import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct } from "@/lib/services/purchasing/products";
import { createOrder, saveOrderDraft, sendOrder } from "@/lib/services/purchasing/orders";
import { getOrder, listOrders } from "@/lib/services/purchasing/orders-lecture";
import { backorderLinks, receiveOrder } from "@/lib/services/purchasing/orders-reception";
import {
  createOrderGroup,
  getOrderGroup,
  listOrderGroups,
  sendOrderGroup,
} from "@/lib/services/purchasing/order-groups";
import { weekSpendUnchecked } from "@/lib/services/purchasing/purchase-budgets";
import { receptionsByDate } from "@/lib/services/purchasing/order-catalog";
import { unpricedLines } from "@/lib/purchasing/unpriced-note";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

/**
 * Audit 360° Achats, tour 42 : le contre-audit du 25/12 n'avait essayé ni les produits commandés par colis ni les frais de
 * livraison par paliers. Tirages fixes (graine), recalculés ici en entiers (millionièmes d'euro), sans rien reprendre du code.
 */
let A: Awaited<ReturnType<typeof makeTenant>>;
const ests: string[] = [];
let sup: string;
let seed = 20261226;
const rnd = (n: number) => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return Math.floor((seed / 2147483648) * n);
};
const TODAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
const DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(
  new Date(Date.now() + 3 * 86_400_000),
);
/** Frais attendus, en centimes : sous 80 € 18,50 € ; dès 80 € 9,90 € ; dès 200 € 4,05 € ; dès 350 € offerts. */
const TIERS = [
  [0, 1850],
  [8000, 990],
  [20000, 405],
  [35000, 0],
] as const;
const feeOf = (cents: number) => TIERS.filter(([from]) => cents >= from).at(-1)![1];
/** quantité (dix-millièmes) × prix (dix-millièmes d'euro) → centimes, demi vers le haut. */
const lineCents = (q: number, p: number) => Number((BigInt(q) * BigInt(p) + 500_000n) / 1_000_000n);
const dec = (n: number) => `${Math.floor(n / 10_000)}.${String(n % 10_000).padStart(4, "0")}`;
const cents = (s: string | null) => Math.round(Number(s) * 100);
const ITEMS = [
  { name: "Tomate pelée test", unit: "kg", pack: 25_000 },
  { name: "Limonade test", unit: "bouteille", pack: 120_000 },
  { name: "Crème test", unit: "L", pack: 7_500 },
  { name: "Citron test", unit: "pièce", pack: 0 },
] as const;
const ids: string[] = [];

const draw = () =>
  ITEMS.map((it, i) => ({ i, it, n: 1 + rnd(9), price: 500 + rnd(90_000) }))
    .filter((_, i) => i === 0 || rnd(3) > 0)
    .map((l) => ({ ...l, q: l.it.pack ? l.n * l.it.pack : l.n * 10_000 }));
type Drawn = ReturnType<typeof draw>;
const goods = (d: Drawn) => d.reduce((s, l) => s + lineCents(l.q, l.price), 0);
const lines = (d: Drawn) => d.map((l) => ({ itemId: ids[l.i]!, amount: String(l.n), unitPriceHt: dec(l.price) }));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tirages");
  const co = await createCompany(A.ctx, { legalName: "Tirages SAS" });
  for (const name of ["Tirage Nord", "Tirage Sud", "Tirage Est"])
    ests.push((await createEstablishment(A.ctx, { companyId: co.id, name })).id);
  sup = (
    await createSupplier(A.ctx, {
      name: "Grossiste Test",
      deliveryFeeMode: "tiers",
      deliveryFeeTiers: TIERS.map(([f, c]) => ({ from: String(f / 100), fee: (c / 100).toFixed(2) })),
    })
  ).id;
  for (const it of ITEMS)
    ids.push(
      (
        await createProduct(A.ctx, {
          name: it.name,
          unit: it.unit,
          category: "food",
          defaultSupplierId: sup,
          ...(it.pack ? { packLabel: "Carton", packSize: dec(it.pack) } : {}),
        })
      ).id,
    );
});
afterAll(async () => {
  await pool.end();
});

describe("colis et frais par paliers, recalculés à part", () => {
  it("40 commandes : lignes, frais, réception partielle, reliquat et dépense de la semaine au centime", async () => {
    let spent = 0;
    const seen = new Set<number>();
    for (let k = 0; k < 40; k++) {
      const d = draw();
      const o = await createOrder(A.ctx, { establishmentId: ests[0]!, supplierId: sup, expectedDate: DAY });
      await saveOrderDraft(A.ctx, o.id, { expectedDate: DAY, lines: lines(d) });
      const ht = goods(d);
      const fee = feeOf(ht);
      seen.add(fee);
      const got = (await getOrder(A.ctx, o.id))!;
      expect(got.lines.map((l) => [l.line.quantity, cents(l.line.lineHt)])).toEqual(
        d.map((l) => [dec(l.q), lineCents(l.q, l.price)]),
      );
      expect([cents(got.order.linesHt), cents(got.order.deliveryFeeHt), cents(got.order.totalHt)]).toEqual([
        ht,
        fee,
        ht + fee,
      ]);
      await sendOrder(A.ctx, o.id);
      if (k % 4 === 0) {
        spent += ht + fee;
        continue;
      }
      // Livré : tout, une partie, ou rien du tout (une fois sur quatre).
      const back = rnd(2) === 1;
      const part = d.map((l) => (k % 4 === 3 ? 0 : rnd(2) ? l.q : rnd(l.q / 100 + 1) * 100));
      await receiveOrder(A.ctx, o.id, {
        receivedDate: TODAY,
        backorder: back,
        lines: got.lines.map((l, i) => ({
          lineId: l.line.id,
          receivedQuantity: dec(part[i]!),
          receivedUnitPriceHt: dec(d[i]!.price),
        })),
      });
      const got2 = (await getOrder(A.ctx, o.id))!;
      const received = d.reduce((s, l, i) => s + lineCents(part[i]!, l.price), 0);
      expect(cents(got2.order.receivedHt)).toBe(received);
      spent += received ? received + fee : 0;
      const { children } = await backorderLinks(A.ctx, o.id);
      const rest = d.map((l, i) => ({ ...l, q: l.q - part[i]! })).filter((l) => l.q > 0);
      expect(children.length).toBe(back && rest.length ? 1 : 0);
      if (children[0]) {
        const bo = (await getOrder(A.ctx, children[0].id))!;
        const none = part.every((q) => q === 0);
        expect(bo.lines.map((l) => l.line.quantity)).toEqual(rest.map((l) => dec(l.q)));
        // Un seul passage du camion par frais : ils suivent le reliquat seulement si rien n'est arrivé.
        expect([cents(bo.order.linesHt), cents(bo.order.deliveryFeeHt)]).toEqual([goods(rest), none ? fee : 0]);
        for (const l of bo.lines)
          if (l.line.packs) expect(Number(l.line.packs) * Number(l.line.packSize)).toBeCloseTo(Number(l.line.quantity));
        spent += goods(rest) + (none ? fee : 0);
      }
    }
    // Les quatre paliers sont vraiment passés.
    expect([...seen].sort((a, b) => a - b)).toEqual([0, 405, 990, 1850]);
    const week = await weekSpendUnchecked(A.ctx.organizationId, ests[0]!);
    expect(cents([...week.spent.values()].reduce((s, m) => s + Number(m.toFixed()), 0).toFixed(2))).toBe(spent);
  }, 120_000);

  it("12 commandes groupées : un seul palier pour le total, partagé sans perdre un centime", async () => {
    for (let k = 0; k < 12; k++) {
      const g = await createOrderGroup(A.ctx, {
        supplierId: sup,
        establishmentIds: ests,
        expectedDate: DAY,
        prefill: false,
      });
      const rows = await db.select().from(schema.purchaseOrders).where(eq(schema.purchaseOrders.groupId, g.id));
      let total = 0;
      for (const o of rows) {
        const d = draw().slice(0, 1 + rnd(2));
        total += goods(d);
        await saveOrderDraft(A.ctx, o.id, { expectedDate: DAY, lines: lines(d) });
      }
      const check = async () => {
        const now = await db.select().from(schema.purchaseOrders).where(eq(schema.purchaseOrders.groupId, g.id));
        expect(now.reduce((s, o) => s + cents(o.linesHt), 0)).toBe(total);
        expect(now.reduce((s, o) => s + cents(o.deliveryFeeHt), 0)).toBe(feeOf(total));
        for (const o of now) {
          expect(cents(o.totalHt)).toBe(cents(o.linesHt) + cents(o.deliveryFeeHt));
          // Part au prorata, à un centime près.
          expect(Math.abs(cents(o.deliveryFeeHt) - (feeOf(total) * cents(o.linesHt)) / total)).toBeLessThanOrEqual(1);
        }
      };
      await check();
      await sendOrderGroup(A.ctx, g.id, TODAY);
      await check();
      expect(await getOrderGroup(A.ctx, g.id)).toBeTruthy();
    }
  }, 120_000);

  it("prix inconnu : compté dans Commandes, Réceptions, Contrôle et les commandes groupées, avant puis après la réception (C03-322)", async () => {
    const o = await createOrder(A.ctx, { establishmentId: ests[0]!, supplierId: sup, expectedDate: DAY });
    await saveOrderDraft(A.ctx, o.id, {
      expectedDate: DAY,
      lines: [
        { itemId: ids[0]!, amount: "1", unitPriceHt: "2" },
        { itemId: ids[1]!, amount: "1", unitPriceHt: "0" },
        { itemId: ids[3]!, amount: "4", unitPriceHt: "0" },
      ],
    });
    await sendOrder(A.ctx, o.id);
    const seen = async () => {
      const list = (await listOrders(A.ctx, [ests[0]!])).find((x) => x.order.id === o.id)!;
      const board = (await receptionsByDate(A.ctx, [ests[0]!])).days
        .flatMap((d) => d.orders)
        .find((x) => x.id === o.id)!;
      const all = (await getOrder(A.ctx, o.id))!.lines.map((l) => l.line);
      const memory = unpricedLines(all, list.order.status === "received");
      return [list.unpriced, board.unpriced, memory];
    };
    expect(await seen()).toEqual([2, 2, 2]);
    const got = (await getOrder(A.ctx, o.id))!;
    // Le premier arrive avec son prix, le second sans : il n'en reste qu'un à confirmer.
    await receiveOrder(A.ctx, o.id, {
      receivedDate: TODAY,
      backorder: false,
      lines: got.lines.map((l) => ({
        lineId: l.line.id,
        receivedQuantity: l.line.quantity,
        receivedUnitPriceHt: l.line.itemId === ids[3] ? "0" : "2",
      })),
    });
    expect(await seen()).toEqual([1, 1, 1]);

    const g = await createOrderGroup(A.ctx, {
      supplierId: sup,
      establishmentIds: ests,
      expectedDate: DAY,
      prefill: false,
    });
    const rows = await db.select().from(schema.purchaseOrders).where(eq(schema.purchaseOrders.groupId, g.id));
    for (const r of rows)
      await saveOrderDraft(A.ctx, r.id, {
        expectedDate: DAY,
        lines: [{ itemId: ids[0]!, amount: "1", unitPriceHt: "0" }],
      });
    expect((await listOrderGroups(A.ctx, ests)).find((x) => x.g.id === g.id)!.unpriced).toBe(3);
    const detail = (await getOrderGroup(A.ctx, g.id))!;
    expect([detail.totals.unpriced, detail.items.map((i) => i.unpriced)]).toEqual([3, [3]]);
  });
});
