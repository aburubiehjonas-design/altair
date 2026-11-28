import { describe, expect, it } from "vitest";
import { valueStock } from "@/lib/finance";

const input = {
  baseline: { quantity: "10", unitCost: "2" },
  lots: [
    { date: "2026-11-05", quantity: "10", unitPrice: "3" },
    { date: "2026-11-10", quantity: "5", unitPrice: "4" },
  ],
  lastPrice: "4",
};

describe("valorisation du stock", () => {
  it("dernier prix : toute la quantité au dernier prix", () => {
    const v = valueStock("dernier_prix", "12", input);
    expect(v.value!.toFixed()).toBe("48.00");
    expect(v.unitCost!.toString()).toBe("4");
  });

  it("CUMP : (10×2 + 10×3 + 5×4) ÷ 25 = 2,80", () => {
    const v = valueStock("cump", "12", input);
    expect(v.unitCost!.toString()).toBe("2.8");
    expect(v.value!.toFixed()).toBe("33.60");
  });

  it("FIFO : le stock restant vient des entrées les plus récentes", () => {
    // 12 restants = 5 × 4 (10/11) + 7 × 3 (05/11) = 41
    const v = valueStock("fifo", "12", input);
    expect(v.value!.toFixed()).toBe("41.00");
    // 22 restants = 5×4 + 10×3 + 7×2 = 64
    expect(valueStock("fifo", "22", input).value!.toFixed()).toBe("64.00");
    // au-delà de toutes les entrées : le surplus au dernier prix (30 = 25 + 5 × 4)
    expect(valueStock("fifo", "30", input).value!.toFixed()).toBe("90.00");
  });

  it("prix inconnu : donnée manquante, jamais 0", () => {
    const v = valueStock("cump", "3", { baseline: { quantity: "2", unitCost: null }, lots: [], lastPrice: null });
    expect(v.value).toBeNull();
    expect(valueStock("dernier_prix", "3", { baseline: null, lots: [], lastPrice: null }).value).toBeNull();
  });

  it("un lot sans prix prend le dernier prix ; sans entrée, CUMP = dernier prix", () => {
    expect(valueStock("cump", "4", { baseline: null, lots: [{ date: "2026-11-01", quantity: "2", unitPrice: null }, { date: "2026-11-02", quantity: "2", unitPrice: "1" }], lastPrice: "3" }).unitCost!.toString()).toBe("2");
    expect(valueStock("cump", "4", { baseline: null, lots: [], lastPrice: "1.5" }).value!.toFixed()).toBe("6.00");
  });

  it("stock nul ou négatif : valeur 0", () => {
    expect(valueStock("fifo", "0", input).value!.toFixed()).toBe("0.00");
    expect(valueStock("cump", "-2", input).value!.toFixed()).toBe("0.00");
  });
});
