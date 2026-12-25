import { describe, expect, it } from "vitest";
import { Money } from "@/lib/finance";
import { findDuplicates } from "@/lib/pennylane/duplicates";
import { unjustifiedFee, type BoardInvoice } from "@/lib/services/finance/invoice-board";
import { effectiveLines, linesHaveQuantities } from "@/lib/pennylane/invoice-file";

const inv = (id: string, v: Partial<BoardInvoice>): BoardInvoice => ({
  id,
  establishmentId: "e",
  number: null,
  supplier: "Marée Durand",
  date: "2026-12-01",
  amountTtc: Money.of("100"),
  deliveryFeeHt: null,
  fileSource: null,
  ...v,
});

describe("Finance lot 1 : règles pures des factures", () => {
  it("doublon : seulement le même numéro (espaces et tirets ignorés) ; même montant à 2 jours ne bloque plus ; jamais entre fournisseurs différents", () => {
    const d = findDuplicates([
      inv("a", { number: "F-12", date: "2026-12-01" }),
      inv("b", { number: "F 12", date: "2026-12-09", amountTtc: Money.of("55") }),
      inv("c", { date: "2026-12-02", amountTtc: Money.of("77") }),
      inv("d", { date: "2026-12-04", amountTtc: Money.of("77") }),
      inv("e", { date: "2026-12-20", amountTtc: Money.of("77") }),
      inv("f", { supplier: "EDF", number: "F-12", date: "2026-12-03" }),
    ]);
    expect(Object.fromEntries(d)).toEqual({ b: "a" });
    // « - » n'est pas un numéro ; trois exemplaires renvoient tous au premier.
    const e = findDuplicates([
      inv("a", { number: "-" }),
      inv("b", { number: "--" }),
      ...["x", "y", "z"].map((id, i) => inv(id, { number: "F-9", date: `2026-12-0${i + 1}` })),
    ]);
    expect(Object.fromEntries(e)).toEqual({ y: "x", z: "x" });
    // C19-091 : la facture déjà payée est l'originale ; celle qui reste à payer est signalée, même plus ancienne.
    const p = findDuplicates([
      inv("a", { number: "F-9", date: "2026-11-01" }),
      inv("b", { number: "F-9", paid: true }),
    ]);
    expect(Object.fromEntries(p)).toEqual({ a: "b" });
    // C19-113 : numérotation qui recommence chaque année, vue sur une longue période : pas un doublon.
    const y = findDuplicates([
      inv("a", { number: "12", date: "2025-01-10", paid: true }),
      inv("b", { number: "12", date: "2026-01-10" }),
      inv("c", { number: "12", date: "2026-02-10" }),
    ]);
    expect(Object.fromEntries(y)).toEqual({ c: "b" });
  });

  it("frais de port injustifiés seulement si le franco en euros est atteint", () => {
    expect(unjustifiedFee(Money.of("12"), Money.of("150"), Money.of("100"))!.toFixed()).toBe("12.00");
    expect(unjustifiedFee(Money.of("12"), Money.of("80"), Money.of("100"))).toBeNull();
    expect(unjustifiedFee(Money.of("12"), Money.of("150"), null)).toBeNull();
    expect(unjustifiedFee(null, Money.of("150"), Money.of("100"))).toBeNull();
  });

  it("lignes retenues : Pennylane si quantités, sinon le fichier de la facture", () => {
    const pl = [
      { label: "Vins", reference: null, quantity: null, unit: null, unitPriceHt: null, lineHt: "72", vatRate: "20" },
    ];
    const file = [
      {
        label: "Côtes du Rhône",
        reference: null,
        quantity: "12",
        unit: "bouteille",
        unitPriceHt: "6",
        lineHt: "72",
        vatRate: "20",
      },
    ];
    expect(linesHaveQuantities(pl)).toBe(false);
    expect(effectiveLines({ lines: pl, fileLines: file })).toBe(file);
    expect(effectiveLines({ lines: file, fileLines: pl })).toBe(file);
    expect(effectiveLines({ lines: pl, fileLines: [] })).toBe(pl);
  });
});
