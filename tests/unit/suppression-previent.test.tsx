import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { NotToldAlert } from "@/components/admin/not-told";

const read = (bookings: number, orders: number) =>
  renderToStaticMarkup(<NotToldAlert notTold={{ bookings, orders }} />).replace(/<[^>]+>/g, " ");

describe("avant de supprimer un restaurant (C16-330)", () => {
  it("rien d'attendu : rien à lire", () => expect(read(0, 0)).toBe(""));
  it("clients et livraisons à venir, au singulier et au pluriel", () => {
    expect(read(1, 0)).toContain("1 réservation est encore à venir : annulez-la d");
    expect(read(1, 0)).not.toContain("commande");
    expect(read(12, 2)).toMatch(/12 réservations sont encore à venir.*2 commandes ne sont pas encore livrées/);
  });
});
