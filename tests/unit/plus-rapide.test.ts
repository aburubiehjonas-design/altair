import { describe, expect, it } from "vitest";
import { D } from "@/lib/finance";
import { fasterAdvice, type SpeedSupplier } from "@/lib/purchasing/best-supplier";

const sup = (p: Partial<SpeedSupplier> & { delivery: string | null }): SpeedSupplier => ({
  chosen: null,
  francoReached: true,
  francoEur: null,
  francoOther: false,
  ...p,
});
const line = (supplierId: string, amount: string, alts: [string, string][]) => ({
  itemId: "banane",
  name: "Banane",
  supplierId,
  amountHt: new D(amount),
  alternatives: alts.map(([s, a]) => ({ supplierId: s, amountHt: new D(a) })),
});

describe("Plus rapide ailleurs", () => {
  it("propose le fournisseur qui livre plus tôt, avec le surcoût", () => {
    const m = fasterAdvice(
      [
        line("x", "10", [
          ["y", "12"],
          ["z", "11"],
        ]),
      ],
      new Map([
        ["x", sup({ delivery: "2026-12-24" })],
        ["y", sup({ delivery: "2026-12-22" })],
        ["z", sup({ delivery: "2026-12-23" })],
      ]),
    );
    expect(m).toHaveLength(1);
    expect(m[0]).toMatchObject({ to: "y", delivery: "2026-12-22", reason: "plus_tard" });
    expect(m[0]!.extraHt.toString()).toBe("2");
  });

  it("franco non atteint : même jour ailleurs suffit, si l'autre fournisseur peut partir", () => {
    const s = new Map([
      ["x", sup({ delivery: "2026-12-22", francoReached: false, francoEur: new D(150) })],
      ["y", sup({ delivery: "2026-12-22", francoReached: false, francoEur: new D(100) })],
      ["z", sup({ delivery: "2026-12-22" })],
    ]);
    // y ne partirait pas non plus (12 € < 100 €) ; z sans franco : proposé.
    expect(
      fasterAdvice(
        [
          line("x", "10", [
            ["y", "12"],
            ["z", "14"],
          ]),
        ],
        s,
      ),
    ).toMatchObject([{ to: "z", reason: "franco" }]);
  });

  it("rien quand l'actuel est déjà le plus rapide, ou quand l'autre a un franco en bouteilles non atteint", () => {
    const s = new Map([
      ["x", sup({ delivery: "2026-12-22" })],
      ["y", sup({ delivery: "2026-12-23" })],
      ["b", sup({ delivery: "2026-12-21", francoReached: false, francoOther: true })],
    ]);
    expect(
      fasterAdvice(
        [
          line("x", "10", [
            ["y", "9"],
            ["b", "9"],
          ]),
        ],
        s,
      ),
    ).toEqual([]);
  });

  it("tient compte de la date choisie dans le panier et d'un fournisseur sans livraison", () => {
    const s = new Map([
      ["x", sup({ delivery: "2026-12-22", chosen: "2026-12-26" })],
      ["y", sup({ delivery: "2026-12-23" })],
      ["n", sup({ delivery: null })],
    ]);
    expect(
      fasterAdvice(
        [
          line("x", "10", [
            ["y", "9"],
            ["n", "1"],
          ]),
        ],
        s,
      ),
    ).toMatchObject([{ to: "y" }]);
  });
});
