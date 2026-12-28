import { expect, it } from "vitest";
import { D } from "@/lib/finance";
import { orderNeed, orderNeedText } from "@/lib/purchasing/order-need";

it("ce qui est déjà en livraison ne se commande pas une seconde fois (CMD-363)", () => {
  expect(orderNeed(new D(10), new D(4)).left?.toString()).toBe("6");
  expect(orderNeed(new D(10), new D(12)).left?.toString()).toBe("0");
  expect(orderNeed(new D(10), undefined)).toMatchObject({ incoming: null });
  expect(orderNeed(null, new D(4)).left).toBeNull();
});

it("la fiche produit dit quoi commander, et ce qui arrive déjà", () => {
  expect(orderNeedText(new D(10), undefined, "kg")).toBe("Commander 10 kg pour revenir au stock cible.");
  expect(orderNeedText(new D(10), new D(4), "kg")).toBe(
    "Commander 6 kg pour revenir au stock cible, en plus de 4 kg déjà en livraison.",
  );
  expect(orderNeedText(new D(10), new D(10), "kg")).toBe("10 kg déjà en livraison : rien de plus à commander.");
  expect(orderNeedText(null, new D(4), "kg")).toBe(
    "4 kg déjà en livraison. Définissez un stock cible pour obtenir la quantité à commander.",
  );
});
