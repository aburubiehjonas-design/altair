import { describe, expect, it } from "vitest";
import { habitByItem, orderHabits, type HabitLine } from "@/lib/purchasing/order-habits";

const A = "item-a",
  B = "item-b",
  S1 = "sup-1",
  S2 = "sup-2";
const line = (
  itemId: string,
  supplierId: string,
  day: string,
  quantity: string,
  extra: Partial<HabitLine> = {},
): HabitLine => ({ itemId, supplierId, day, quantity, packs: null, packSize: null, ...extra });

describe("habitudes de commande (lot 2, A-14)", () => {
  it("ignore un produit commandé une seule fois", () => {
    expect(orderHabits([line(A, S1, "2026-12-01", "3")], "2026-12-14")).toEqual([]);
  });

  it("propose la médiane, arrondie au colis de la fiche, quand l'intervalle habituel est atteint", () => {
    // Colis de 6 : 12, 18, 12 → 2, 3, 2 colis → médiane 2. Tous les 7 jours, dernier le 07 → dû le 13.
    const lines = ["2026-11-23", "2026-11-30", "2026-12-07"].map((d, i) =>
      line(A, S1, d, ["12", "18", "12"][i]!, { packSize: "6", packs: "2" }),
    );
    const [h] = orderHabits(lines, "2026-12-13", new Map([[A, "6"]]));
    expect(h).toMatchObject({
      itemId: A,
      supplierId: S1,
      orders: 3,
      usual: "2",
      inPacks: true,
      everyDays: 7,
      lastDay: "2026-12-07",
      due: true,
    });
    expect(orderHabits(lines, "2026-12-10", new Map([[A, "6"]]))[0]!.due).toBe(false);
  });

  it("n'est pas dû le lendemain d'une commande, l'est une fois l'intervalle passé même si le bon n'a pas été réceptionné", () => {
    const lines = [line(A, S1, "2026-11-30", "2"), line(A, S1, "2026-12-07", "2")];
    expect(orderHabits(lines, "2026-12-08")[0]!.due).toBe(false);
    expect(orderHabits(lines, "2026-12-20")[0]!.due).toBe(true);
  });

  it("sans colis, garde l'unité de stock (arrondi au centième supérieur sous 10)", () => {
    const lines = [line(B, S1, "2026-12-01", "1.234"), line(B, S1, "2026-12-08", "1.236")];
    expect(orderHabits(lines, "2026-12-15")[0]).toMatchObject({ usual: "1.24", inPacks: false });
  });

  it("garde le fournisseur le plus habituel par produit", () => {
    const lines = [
      line(A, S1, "2026-12-01", "1"),
      line(A, S1, "2026-12-08", "1"),
      line(A, S2, "2026-11-20", "1"),
      line(A, S2, "2026-11-27", "1"),
      line(A, S2, "2026-12-04", "1"),
    ];
    expect(habitByItem(orderHabits(lines, "2026-12-14")).get(A)!.supplierId).toBe(S2);
  });
});
