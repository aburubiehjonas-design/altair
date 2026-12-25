import { describe, expect, it } from "vitest";
import { pennylaneChargeLines, type AltairPurchaseDoc } from "@/lib/pennylane/categories";
import { Money } from "@/lib/finance/money";

const jour = (n: number) => new Date(Date.UTC(2026, 0, 1) + n * 86_400_000).toISOString().slice(0, 10);
const piece = (id: string, date: string, thirdParty: string, ht: string) => ({
  id,
  establishmentId: "e",
  date,
  number: id,
  thirdParty,
  raw: { currency_amount_before_tax: ht },
  categories: [{ id: "c", groupId: null, label: "Loyer", weight: null }],
});

describe("gros volumes (C12-115)", () => {
  it("20 000 factures Pennylane se rapprochent sans tout relire pour chacune", () => {
    const invoices = Array.from({ length: 20_000 }, (_, i) =>
      piece(`P${i}`, jour(i % 1095), `Fournisseur ${i % 60}`, "120"),
    );
    const t = performance.now();
    const r = pennylaneChargeLines({ invoices, mapping: new Map(), altairPurchases: [] });
    // Avant : 4,5 s sur un poste rapide ; maintenant moins d'une demi-seconde.
    expect(performance.now() - t).toBeLessThan(3000);
    expect(r.lines.length + r.purchases.length + r.skipped.length).toBe(20_000);
  });

  it("un relevé reprend les livraisons d'après la facture précédente la plus récente du fournisseur", () => {
    const livraison = (invoiceId: string, date: string): AltairPurchaseDoc => ({
      invoiceId,
      establishmentId: "e",
      date,
      number: null,
      supplier: "Pomona",
      totalHt: "100",
    });
    const r = pennylaneChargeLines({
      invoices: [
        piece("ancienne", "2026-01-08", "Pomona", "777"),
        piece("recente", "2026-01-15", "Pomona", "777"),
        piece("autre", "2026-01-25", "Un autre fournisseur", "777"),
        piece("releve", "2026-01-31", "Pomona", "300"),
      ],
      mapping: new Map(),
      altairPurchases: [
        livraison("a", "2026-01-05"),
        livraison("b", "2026-01-12"),
        livraison("c", "2026-01-20"),
        livraison("d", "2026-01-24"),
        livraison("f", "2026-01-28"),
      ],
    });
    expect(r.skipped.find((x) => x.recordId === "releve")).toMatchObject({
      reason: "to_confirm",
      statementOf: ["c", "d", "f"],
    });
  });

  it("l'arrondi au centime garde le demi-centime d'une division infinie", () => {
    expect(Money.of("3963.54").mul(Money.of("23").amount.div(92)).toFixed()).toBe("990.89");
    expect(Money.of("990.885").toMinor()).toBe(99089n);
    expect(Money.fromMinor(-1050).toFixed()).toBe("-10.50");
  });
});
