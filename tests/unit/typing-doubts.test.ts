import { describe, expect, it } from "vitest";
import { orderDoubt, receptionDoubt } from "@/lib/purchasing/typing-doubts";

const plain = (s: string | null) => s?.replace(/[\u00a0\u202f]/g, " ") ?? null;
const order = (amount: string, usual: string | null) => ({ name: "Beurre", unit: "kg", amount, usual });
const received = (q: string, p: string) => ({
  name: "Beurre",
  unit: "kg",
  ordered: "10",
  received: q,
  orderedPrice: "2",
  receivedPrice: p,
});

describe("fautes de frappe relues avant l'envoi", () => {
  it("commande : 100 pour 10 fait poser la question, pas une grosse semaine ni un produit nouveau", () => {
    expect(orderDoubt([order("30", "10"), order("500", null), order("5", "0")])).toBeNull();
    expect(plain(orderDoubt([order("100", "10")]))).toBe(
      "Commander beaucoup plus que d'habitude ? Beurre, 100 kg au lieu de 10 kg d'habitude.",
    );
  });

  it("réception : quantité ou prix très loin de la commande", () => {
    expect(
      receptionDoubt([received("10", "2"), received("12", "2.4"), received("0", "20"), received("10", "0")]),
    ).toBeNull();
    expect(plain(receptionDoubt([received("100", "2")]))).toContain("Beurre, 100 kg reçus pour 10 kg commandés.");
    expect(plain(receptionDoubt([received("10", "20")]))).toMatch(/Beurre, 20,00 € au lieu de 2,00 €\./);
    expect(plain(receptionDoubt([received("10", "0.2")]))).toMatch(/0,20 € au lieu de 2,00 €/);
  });

  it("au-delà de trois produits, le reste est compté", () => {
    expect(plain(orderDoubt(Array.from({ length: 5 }, () => order("100", "10"))))).toMatch(/ ; et 2 autres\.$/);
  });
});
