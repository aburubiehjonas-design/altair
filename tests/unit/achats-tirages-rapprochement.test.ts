import { describe, expect, it } from "vitest";
import { matchDocument, overchargedHt, type DocumentLine, type ExpectedLine } from "@/lib/finance";
import { Money } from "@/lib/finance/money";
import { settleCredit } from "@/lib/purchasing/credit-settlement";

/**
 * Audit 360° Achats, tour 44 : commande et document fournisseur tirés au hasard (graine fixe), écarts recalculés ici en
 * entiers sans rien reprendre du code. Quantités en millièmes d'unité de stock, prix en dix-millièmes d'euro, sommes en centimes.
 */
let seed = 44_2026;
const rnd = (n: number) => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return Math.floor((seed / 2147483648) * n);
};
const PRODUCTS = [
  { name: "Saumon frais", unit: "kg", pack: 5000 },
  { name: "Beurre doux", unit: "kg", pack: 10_000 },
  { name: "Huile olive", unit: "L", pack: 15_000 },
  { name: "Limonade artisanale", unit: "bouteille", pack: 12_000 },
  { name: "Citron vert", unit: "pièce", pack: 0 },
  { name: "Farine blé", unit: "kg", pack: 25_000 },
  { name: "Persil plat", unit: "botte", pack: 0 },
] as const;
const EXTRAS = ["Consigne palette", "Champagne brut", "Torchon coton"];
const dec = (n: number | bigint, digits: number) => {
  const s = String(n).padStart(digits + 1, "0");
  return `${s.slice(0, -digits)}.${s.slice(-digits)}`;
};
/** millièmes × dix-millièmes d'euro → centimes, demi vers le haut. */
const cents = (q: number, p: number) => Number((BigInt(q) * BigInt(p) + 50_000n) / 100_000n);

/** La même quantité, écrite comme les fournisseurs l'écrivent. */
function written(p: (typeof PRODUCTS)[number], q: number, price: number) {
  const same = { quantity: dec(q, 3), unit: p.unit as string, unitPriceHt: dec(price, 4) };
  const way = rnd(4);
  if (way === 1 && p.pack && q % p.pack === 0 && q > 0)
    return {
      quantity: String(q / p.pack),
      unit: rnd(2) ? "colis" : "CT",
      unitPriceHt: dec((price * p.pack) / 1000, 4),
    };
  if (way === 2 && p.unit === "kg") return { quantity: String(q), unit: "g", unitPriceHt: null };
  if (way === 2 && p.unit === "L") return { quantity: dec(q, 1), unit: "cl", unitPriceHt: null };
  if (way === 3) return { ...same, quantity: same.quantity.replace(".", ","), unit: p.unit.toUpperCase() };
  return same;
}

describe("rapprochement commande, livraison, facture : tirages au hasard", () => {
  it("3 000 documents : manquants, quantités, prix, lignes en plus et montant à réclamer, sans un centime d'écart", () => {
    const wrong: string[] = [];
    let lines = 0,
      claimed = 0;
    for (let n = 0; n < 3000; n++) {
      const expected: ExpectedLine[] = [],
        doc: DocumentLine[] = [];
      const want: Record<string, string> = {};
      let over = 0,
        net = 0;
      for (const p of PRODUCTS.filter((_, i) => i === n % PRODUCTS.length || rnd(2))) {
        const whole = p.unit === "pièce" || p.unit === "botte" || p.unit === "bouteille";
        const q = p.pack && rnd(2) ? p.pack * (1 + rnd(6)) : whole ? 1000 * (1 + rnd(30)) : 1000 + rnd(20_000);
        const price = 10_000 + rnd(300_000);
        expected.push({
          lineId: p.name,
          itemId: p.name,
          name: p.name,
          unit: p.unit,
          packSize: p.pack ? dec(p.pack, 3) : null,
          quantity: dec(q, 3),
          unitPriceHt: dec(price, 4),
        });
        lines++;
        const due = cents(q, price);
        const kind = rnd(6);
        if (kind === 0) {
          want[p.name] = "manquant";
          net -= due;
          continue;
        }
        let bq = q,
          bp = price;
        if (kind === 1 || kind === 3) bq = p.pack && q % p.pack === 0 ? q + p.pack * (rnd(2) ? 1 : -1) : q + 1000;
        if (kind === 2 || kind === 3) bp = Math.max(1000, price + (rnd(2) ? 1 : -1) * 100 * (2 + rnd(150)));
        const total = cents(bq, bp);
        const gaps = [bq === 0 ? "manquant" : bq !== q ? "quantite" : null, bq > 0 && bp !== price ? "prix" : null];
        want[p.name] = gaps.filter(Boolean).join("+");
        const impact = total - due;
        net += impact;
        if (want[p.name] && impact > 0) over += impact;
        doc.splice(rnd(doc.length + 1), 0, {
          label: rnd(2) ? p.name.toUpperCase() : `${p.name} origine France`,
          ...written(p, bq, bp),
          lineHt: dec(total, 2),
        });
      }
      if (rnd(4) === 0) {
        const total = 100 + rnd(9000);
        const label = EXTRAS[rnd(EXTRAS.length)]!;
        doc.splice(rnd(doc.length + 1), 0, { label, quantity: "1", unit: "pièce", lineHt: dec(total, 2) });
        want[label] = "en_plus";
        over += total;
        net += total;
      }
      const m = matchDocument(expected, doc);
      const got = Object.fromEntries(m.lines.map((l) => [l.expected?.name ?? l.doc!.label, l.gaps.join("+")]));
      for (const k of Object.keys(want))
        if (got[k] !== want[k]) wrong.push(`${n} ${k} : « ${got[k]} » au lieu de « ${want[k]} »`);
      if (m.lines.length !== Object.keys(want).length) wrong.push(`${n} : ${m.lines.length} lignes`);
      if (overchargedHt(m).toFixed() !== dec(over, 2))
        wrong.push(`${n} : ${overchargedHt(m).toFixed()} / ${dec(over, 2)}`);
      if (!m.impactHt.equals(Money.of(net < 0 ? `-${dec(-net, 2)}` : dec(net, 2)))) wrong.push(`${n} : total ${net}`);
      claimed += over;
    }
    expect(wrong.slice(0, 12)).toEqual([]);
    expect(lines).toBeGreaterThan(10_000);
    expect(claimed).toBeGreaterThan(0);
  });

  it("produit écrit « 0 » sur le document (rupture) : manquant et chiffré, ou conforme si rien n'était attendu (C03-269)", () => {
    const line = (quantity: string): ExpectedLine => ({
      lineId: "l",
      itemId: "i",
      name: "Beurre doux",
      unit: "kg",
      quantity,
      unitPriceHt: "8",
    });
    const zero = [{ label: "BEURRE DOUX", quantity: "0", unit: "kg", unitPriceHt: "8", lineHt: "0,00" }];
    const missing = matchDocument([line("5")], zero);
    expect([missing.status, missing.lines[0]!.gaps, missing.lines[0]!.note]).toEqual(["ecart", ["manquant"], null]);
    expect(missing.impactHt.toFixed()).toBe("-40.00");
    // Facture d'un produit jamais reçu, écrit pour mémoire à 0 : la commande restait « à compléter » pour toujours.
    expect(matchDocument([line("0")], zero).status).toBe("ok");
  });

  it("2 000 demandes d'avoir : reçu, reste et dépassement s'additionnent toujours au montant demandé", () => {
    for (let n = 0; n < 2000; n++) {
      const asked = 1 + rnd(50_000);
      const got = Array.from({ length: rnd(5) }, () => 1 + rnd(20_000));
      const sum = got.reduce((a, b) => a + b, 0);
      const sent = rnd(2) === 1,
        decided = rnd(4) === 0;
      const s = settleCredit({
        requestedHt: Money.of(dec(asked, 2)),
        receivedHt: got.map((c) => Money.of(dec(c, 2))),
        sent,
        settledByDecision: decided,
      });
      expect([s.receivedHt.toFixed(), s.remainingHt.toFixed(), s.overHt.toFixed(), s.status]).toEqual([
        dec(sum, 2),
        dec(Math.max(0, asked - sum), 2),
        dec(Math.max(0, sum - asked), 2),
        sum === 0 ? (sent ? "sent" : "open") : sum >= asked || decided ? "accepted" : "partial",
      ]);
    }
  });
});
