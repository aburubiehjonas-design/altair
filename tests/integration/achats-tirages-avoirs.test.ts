import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct } from "@/lib/services/purchasing/products";
import { createOrder, saveOrderDraft, sendOrder } from "@/lib/services/purchasing/orders";
import { getOrder } from "@/lib/services/purchasing/orders-lecture";
import { receiveOrder } from "@/lib/services/purchasing/orders-reception";
import { creditLineAmount } from "@/lib/services/finance/credit-requests-commun";
import { suggestionsFromOrder } from "@/lib/services/finance/credit-requests-propositions";
import { orderControlBoard } from "@/lib/services/purchasing/order-control";
import { pennylaneInvoiceControl } from "@/lib/services/purchasing/supplier-control-factures";
import { Money } from "@/lib/finance";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

/**
 * Audit 360° Achats, tour 44 : commandes reçues en partie et facturées trop cher ou en trop, tirées au hasard (graine fixe).
 * Le montant à réclamer est recalculé ici en entiers et comparé à la demande d'avoir préparée et au tableau de contrôle.
 * Une commande par fournisseur : la facture ne peut être rattachée qu'à elle. Factures posées en base, aucun appel réseau.
 */
let A: Awaited<ReturnType<typeof makeTenant>>, est: string;
let seed = 442026;
const rnd = (n: number) => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return Math.floor((seed / 2147483648) * n);
};
const TODAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
const NAMES = ["Gobelet carton", "Tomate grappe", "Mozzarella bufflonne", "Vinaigre balsamique", "Serviette blanche"];
const dec = (n: number | bigint, digits: number) => {
  const s = String(n).padStart(digits + 1, "0");
  return `${s.slice(0, -digits)}.${s.slice(-digits)}`;
};
/** unités entières × dix-millièmes d'euro → centimes, demi vers le haut. */
const cents = (q: number, p: number) => Number((BigInt(q) * BigInt(p) + 50n) / 100n);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tirages avoirs");
  const co = await createCompany(A.ctx, { legalName: "Tirages SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Tirage Nord" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("montant réclamé au fournisseur : tirages au hasard", () => {
  it("30 factures trop chères ou trop longues : la demande réclame le trop-payé réel, à 2 centimes par ligne", async () => {
    const wrong: string[] = [];
    let lines = 0;
    for (let n = 0; n < 30; n++) {
      const supplier = `Fournisseur ${String.fromCharCode(65 + (n % 26))}${n} Test`;
      const sup = (await createSupplier(A.ctx, { name: supplier })).id;
      const drawn: { itemId: string; name: string; q: number; price: number; got: number; bp: number; bq: number }[] =
        [];
      for (const name of NAMES.filter((_, i) => i === n % NAMES.length || rnd(2))) {
        const itemId = (
          await createProduct(A.ctx, {
            name: `${name} ${n}`,
            unit: "pièce",
            category: "food",
            defaultSupplierId: sup,
            catalogPriceHt: "1",
          })
        ).id;
        const q = 10 + rnd(600),
          price = 10_000 + rnd(40_000);
        const got = rnd(3) ? q : q - 1 - rnd(9);
        // Facturé : juste, plus cher (de 1 à 40 centimes, au dix-millième), ou au-delà du reçu.
        const kind = rnd(4);
        const bp = kind === 1 || kind === 3 ? price + 100 + rnd(3900) : price;
        const bq = kind >= 2 ? got + 1 + rnd(20) : got;
        drawn.push({ itemId, name: `${name} ${n}`, q, price, got, bp, bq });
      }
      const po = (await createOrder(A.ctx, { establishmentId: est, supplierId: sup, expectedDate: TODAY })).id;
      await saveOrderDraft(A.ctx, po, {
        expectedDate: TODAY,
        lines: drawn.map((d) => ({ itemId: d.itemId, amount: String(d.q), unitPriceHt: dec(d.price, 4) })),
      });
      await sendOrder(A.ctx, po);
      const o = (await getOrder(A.ctx, po))!;
      await receiveOrder(A.ctx, po, {
        receivedDate: TODAY,
        lines: o.lines.map((l) => ({
          lineId: l.line.id,
          receivedQuantity: String(drawn.find((d) => d.itemId === l.line.itemId)!.got),
          receivedUnitPriceHt: l.line.unitPriceHt,
        })),
      });
      await db.insert(schema.pennylaneRecords).values({
        organizationId: A.org.id,
        establishmentId: est,
        kind: "supplier_invoice",
        externalId: `inv-${n}`,
        number: `T-${n}`,
        thirdParty: supplier,
        date: TODAY,
        amount: dec(
          drawn.reduce((t, d) => t + cents(d.bq, d.bp), 0),
          2,
        ),
        lines: drawn.map((d) => ({
          label: d.name,
          reference: null,
          quantity: String(d.bq),
          unit: "pièce",
          unitPriceHt: dec(d.bp, 4),
          lineHt: dec(cents(d.bq, d.bp), 2),
          vatRate: "5.5",
        })),
      });
      const sug = (await suggestionsFromOrder(A.ctx, po))!;
      if (!sug.pennylane) wrong.push(`${n} : facture non rattachée`);
      let over = 0;
      for (const d of drawn) {
        lines++;
        const due = cents(d.bq, d.bp) - cents(d.got, d.price);
        over += Math.max(0, due);
        const claimed = Money.sum(
          sug.suggestions.filter((x) => x.itemId === d.itemId).map((x) => creditLineAmount(x.quantity, x.unitPriceHt)),
        );
        if (Math.abs(Math.round(Number(claimed.toFixed()) * 100) - due) > 2)
          wrong.push(`${n} ${d.name} : réclamé ${claimed.toFixed()}, trop payé ${dec(due, 2)} (${JSON.stringify(d)})`);
      }
      const row = (await orderControlBoard(A.ctx, [est], { from: TODAY, to: TODAY }, { supplierId: sup })).rows[0]!;
      if (row.gapHt?.toFixed() !== dec(over, 2)) wrong.push(`${n} : tableau ${row.gapHt?.toFixed()} / ${dec(over, 2)}`);
    }
    expect(wrong.slice(0, 10)).toEqual([]);
    expect(lines).toBeGreaterThan(60);
  }, 120_000);

  it("fournisseurs aux noms proches : la facture va à celui dont elle porte le nom (C03-271)", async () => {
    const make = async (name: string, item: string) => {
      const supplierId = (await createSupplier(A.ctx, { name })).id;
      const itemId = (
        await createProduct(A.ctx, { name: item, unit: "pièce", category: "food", defaultSupplierId: supplierId })
      ).id;
      const po = (await createOrder(A.ctx, { establishmentId: est, supplierId, expectedDate: TODAY })).id;
      await saveOrderDraft(A.ctx, po, { expectedDate: TODAY, lines: [{ itemId, amount: "10", unitPriceHt: "2" }] });
      await sendOrder(A.ctx, po);
      return po;
    };
    const invoice = (externalId: string, thirdParty: string, labels: string[]) =>
      db.insert(schema.pennylaneRecords).values({
        organizationId: A.org.id,
        establishmentId: est,
        kind: "supplier_invoice",
        externalId,
        number: externalId,
        thirdParty,
        date: TODAY,
        amount: "60",
        lines: labels.map((label) => ({
          label,
          reference: null,
          quantity: "10",
          unit: "pièce",
          unitPriceHt: "3",
          lineHt: "30",
          vatRate: "5.5",
        })),
      });
    const numbers = async () =>
      new Map(
        (await orderControlBoard(A.ctx, [est], { from: TODAY, to: TODAY })).rows.map((r) => [
          r.orderId,
          r.invoice.number,
        ]),
      );
    const shop = await make("Halle Lambert", "Citron jaune");
    const drinks = await make("Halle Lambert Boissons", "Limonade rose");
    // Le citron figure aussi sur la facture du marchand de boissons : seule celle-ci est arrivée.
    await invoice("BOI-1", "HALLE LAMBERT BOISSONS", ["Limonade rose", "Citron jaune"]);
    let got = await numbers();
    expect([got.get(shop), got.get(drinks)]).toEqual([null, "BOI-1"]);
    await invoice("HAL-1", "HALLE LAMBERT", ["Citron jaune"]);
    got = await numbers();
    expect([got.get(shop), got.get(drinks)]).toEqual(["HAL-1", "BOI-1"]);

    // Même fournisseur enregistré deux fois : toutes les lignes sont dans la commande, la facture reste rattachée.
    const twice = await make("Verger Dumas", "Poire conférence");
    await createSupplier(A.ctx, { name: "Verger Dumas Rungis" });
    await invoice("VER-1", "VERGER DUMAS RUNGIS", ["Poire conférence"]);
    expect((await numbers()).get(twice)).toBe("VER-1");
  });

  it("fournisseurs du même groupe : une facture « POMONE » ne sert qu'à la commande dont elle porte les produits (C03-272, C03-273)", async () => {
    const make = async (name: string, item: string) => {
      const supplierId = (await createSupplier(A.ctx, { name })).id;
      const itemId = (
        await createProduct(A.ctx, { name: item, unit: "pièce", category: "food", defaultSupplierId: supplierId })
      ).id;
      const po = (await createOrder(A.ctx, { establishmentId: est, supplierId, expectedDate: TODAY })).id;
      await saveOrderDraft(A.ctx, po, { expectedDate: TODAY, lines: [{ itemId, amount: "10", unitPriceHt: "2" }] });
      await sendOrder(A.ctx, po);
      return po;
    };
    const invoice = (externalId: string, thirdParty: string, label: string) =>
      db.insert(schema.pennylaneRecords).values({
        organizationId: A.org.id,
        establishmentId: est,
        kind: "supplier_invoice",
        externalId,
        number: externalId,
        thirdParty,
        date: TODAY,
        amount: "20",
        lines: [
          { label, reference: null, quantity: "10", unit: "pièce", unitPriceHt: "2", lineHt: "20", vatRate: "5.5" },
        ],
      });
    /** Numéro vu du tableau de contrôle, puis de la commande elle-même : la même règle partout. */
    const seen = async (po: string) => [
      (await orderControlBoard(A.ctx, [est], { from: TODAY, to: TODAY })).rows.find((r) => r.orderId === po)!.invoice
        .number,
      (await pennylaneInvoiceControl(A.ctx, po))!.invoice?.number ?? null,
    ];
    const cold = await make("Pomone Passion Froid", "Crevette rose");
    const fresh = await make("Pomone Terre Azur", "Radis botte");
    await invoice("POM-1", "POMONE", "Radis botte");
    expect([await seen(cold), await seen(fresh)]).toEqual([
      [null, null],
      ["POM-1", "POM-1"],
    ]);
    await invoice("POM-2", "PASSIONFROID GROUPE POMONE", "Crevette rose");
    expect([await seen(cold), await seen(fresh)]).toEqual([
      ["POM-2", "POM-2"],
      ["POM-1", "POM-1"],
    ]);
  });
});
