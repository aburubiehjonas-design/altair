import { describe, expect, it } from "vitest";
import { D } from "@/lib/finance";
import { eurosCourts, feeText } from "@/lib/purchasing/delivery-fee-text";

const plain = (s: string | null) => s?.replace(/\s/g, " ") ?? null;
const tiers = (...t: [string, string][]) =>
  plain(
    feeText({
      deliveryFeeMode: "tiers",
      deliveryFeeFixed: null,
      deliveryFeePercent: null,
      deliveryFeeTiers: t.map(([from, fee]) => ({ from, fee })),
    }),
  );
const other = (deliveryFeeMode: string, x: { fixed?: string; percent?: string } = {}) =>
  plain(
    feeText({
      deliveryFeeMode,
      deliveryFeeFixed: x.fixed ?? null,
      deliveryFeePercent: x.percent ?? null,
      deliveryFeeTiers: null,
    }),
  );

describe("C03-263 : frais de livraison en clair dans le comparatif", () => {
  it("paliers : le montant et le seuil offert, plus « 4 paliers »", () => {
    expect(tiers(["0", "15"], ["150", "0"])).toBe("15 € sous 150 €, puis offerts");
    expect(tiers(["0", "18.5"], ["80", "9.90"], ["200", "4.05"], ["350", "0"])).toBe(
      "de 4,05 € à 18,50 € sous 350 €, puis offerts",
    );
    expect(tiers(["0", "20"], ["100", "10"])).toBe("de 10 € à 20 € selon le montant");
    expect(tiers(["0", "12"])).toBe("12 € par livraison");
    // Rien sous 50 € (règle de calcul), puis payant : jamais « puis offerts ».
    expect(tiers(["50", "8"])).toBe("de 0 € à 8 € selon le montant");
    expect(tiers(["0", "0"])).toBe("Offerts");
    expect(tiers()).toBeNull();
  });
  it("autres modes inchangés, donnée absente jamais inventée", () => {
    expect(other("fixed", { fixed: "9.5" })).toBe("9,50 € par livraison");
    expect(other("fixed", { fixed: "0" })).toBe("Offerts");
    expect(other("fixed")).toBeNull();
    expect(other("percent", { percent: "0.035" })).toBe("3,5 % de la commande");
    expect(other("none")).toBe("aucun renseigné");
  });
  it("les centimes nuls ne s'écrivent pas", () => {
    expect([plain(eurosCourts(new D("96"))), plain(eurosCourts(new D("1200.40")))]).toEqual(["96 €", "1 200,40 €"]);
  });
});
