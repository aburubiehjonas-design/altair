import { describe, expect, it } from "vitest";
import { uninvoicedWarning } from "@/lib/services/purchasing/uninvoiced-deliveries";

const d = (supplier: string, date: string, amountHt = "10.00", establishmentId = "e1") => ({
  orderId: `${supplier}-${date}`,
  establishmentId,
  supplier,
  date,
  amountHt,
});
const f = (supplier: string, date: string, establishmentId = "e1") => ({ supplier, date, establishmentId });

describe("Avertissement des livraisons sans facture (C19-217)", () => {
  it("rien à dire sans livraison, ou quand une facture proche du fournisseur existe", () => {
    expect(uninvoicedWarning([], [], [])).toBeNull();
    expect(uninvoicedWarning([d("Metro", "2026-11-10")], [f("METRO FRANCE SAS", "2026-11-30")], [])).toBeNull();
  });
  it("une facture d'un autre restaurant, d'un autre fournisseur ou trop loin ne couvre rien", () => {
    const l = [d("Metro", "2026-11-10")];
    for (const x of [f("Metro", "2026-11-12", "e2"), f("Pomona", "2026-11-12"), f("Metro", "2026-12-20")])
      expect(uninvoicedWarning(l, [x], [])).toContain("1 livraison reçue sans facture (10,00 € HT : Metro)");
  });
  it("une charge d'achats saisie ce jour-là écarte la livraison, pas un loyer", () => {
    const c = { establishmentId: "e1", periodStart: "2026-11-01", periodEnd: "2026-11-30" };
    expect(uninvoicedWarning([d("Metro", "2026-11-10")], [], [{ ...c, category: "food" }])).toBeNull();
    expect(uninvoicedWarning([d("Metro", "2026-11-10")], [], [{ ...c, category: "rent" }])).not.toBeNull();
  });
  it("total exact et trois fournisseurs nommés au plus", () => {
    const w = uninvoicedWarning(
      ["Alpha", "Bravo", "Charlie", "Delta"].map((s) => d(s, "2026-11-10", "0.10")),
      [],
      [],
    );
    expect(w).toContain("4 livraisons reçues sans facture (0,40 € HT : Alpha, Bravo, Charlie et 1 autre)");
    expect(w).toContain("elles ne sont pas comptées");
  });
});
