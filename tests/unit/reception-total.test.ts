import { describe, expect, it } from "vitest";
import { receptionTotals } from "@/lib/purchasing/reception-total";

const line = (quantity: string, unitPriceHt: string, received: string | null, receivedPrice: string | null) => ({
  quantity,
  unitPriceHt,
  received,
  receivedPrice,
});

describe("totaux d'une réception (C03-317)", () => {
  it("prix inconnu à la commande : compté dans le livré, jamais en écart", () => {
    const t = receptionTotals([line("18", "0", "18", "7.90"), line("18", "5", "15", "5")]);
    expect([t.total.toFixed(), t.ordered.toFixed(), t.gap.toFixed()]).toEqual(["217.20", "90.00", "-15.00"]);
    expect([t.toConfirm, t.stillUnknown]).toEqual([1, 0]);
  });
  it("prix toujours inconnu à la livraison : signalé, sauf si rien n'est livré", () => {
    expect(receptionTotals([line("2", "0", "2", "0")]).stillUnknown).toBe(1);
    expect(receptionTotals([line("2", "0", "0", "0")]).stillUnknown).toBe(0);
  });
  it("offert : l'écart reste compté ; tous les prix connus : écart = livré moins commandé", () => {
    const t = receptionTotals([line("3", "8", "3", "0"), line("2", "4", "2", "4.50")]);
    expect(t.gap.toFixed()).toBe("-23.00");
    expect(t.gap.equals(t.total.sub(t.ordered))).toBe(true);
    expect(t.toConfirm).toBe(0);
  });
  it("saisie illisible : comptée 0, comme avant", () => {
    expect(receptionTotals([line("2", "4", null, "4")]).gap.toFixed()).toBe("-8.00");
  });
});
