import { describe, expect, it } from "vitest";
import { D } from "@/lib/finance";
import { matchDocument, type ExpectedLine } from "@/lib/finance/document-match";
import { parseDeliveryNoteText } from "@/lib/ocr/delivery-note-text";
import { deliveryCalendar, earliestDelivery } from "@/lib/purchasing/order-day";

const line = (text: string, names: string[]) => parseDeliveryNoteText(text, names).lines[0];

describe("C03-368 : bon de livraison, ce qui n'est pas arrivé", () => {
  it("deux commandés, aucun livré : la quantité est zéro, pas deux", () => {
    expect(line("Saucisse   2   0   12,00   0,00", ["Saucisse"])).toMatchObject({
      quantity: "0",
      unitPriceHt: "12",
      lineHt: "0",
    });
    // Offert : la quantité reste un.
    expect(line("Basilic   1   0,00   0,00", ["Basilic"])).toMatchObject({ quantity: "1", unitPriceHt: "0" });
  });
  it("un produit repris n'est pas un produit livré", () => {
    expect(line("Tomate   -2   2,40   -4,80", ["Tomate"])).toMatchObject({ quantity: null, unitPriceHt: null });
    expect(line("Crevettes - 16/20   2   12,00   24,00", ["Crevettes 16/20"])).toMatchObject({ quantity: "2" });
  });
  it("des colonnes séparées par des tirets gardent quantité et prix (CA03-21)", () => {
    const read = (t: string, n: string) => {
      const l = line(t, [n])!;
      return [l.quantity, l.unit, l.lineHt];
    };
    expect(read("Evian 1L - 6 bouteilles - 4,80 €", "Evian 1L")).toEqual(["6", "bouteilles", "4.8"]);
    expect(read("Tomate grappe - 5 kg - 12,50 €", "Tomate grappe")).toEqual(["5", "kg", "12.5"]);
    expect(read("Jambon - tranché - 2 - 8,00 - 16,00", "Jambon tranché")).toEqual(["2", null, "16"]);
    expect(line("Beurre doux - 10 x 250 g - 18,40", ["Beurre doux"])!.quantity).not.toBeNull();
  });
  it("deux plateaux de trente œufs ne sont pas deux œufs", () => {
    const l = line("Oeufs plein air x30   2   plt   6,50   13,00", ["Oeufs plein air"])!;
    expect(l).toMatchObject({ quantity: "2", unit: "plt" });
    const expected = {
      itemId: "oeufs",
      name: "Oeufs plein air",
      ref: null,
      unit: "pièce",
      quantity: "60",
      packSize: "30",
      unitPriceHt: "0.216667",
    } as unknown as ExpectedLine;
    const [m] = matchDocument([expected], [l]).lines;
    expect(m).toMatchObject({ docQuantity: new D(60), gaps: [] });
  });
});

describe("C03-367 : fournisseur qui livre le jour même", () => {
  it("la date proposée est dans la liste", () => {
    const r = { deliveryDays: [], cutoff: "10:00", leadTimeDays: 0 };
    for (const [time, day] of [
      ["08:00", "2026-12-07"],
      ["11:00", "2026-12-08"],
    ] as const) {
      expect(earliestDelivery("2026-12-07", time, r)).toBe(day);
      expect(deliveryCalendar("2026-12-07", time, r).find((d) => d.ok)?.date).toBe(day);
    }
  });
});
