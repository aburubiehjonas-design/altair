import { describe, expect, it } from "vitest";
import { cardCodeFromQr } from "@/lib/loyalty/card-qr";

describe("numéro de carte de fidélité lu dans le QR", () => {
  it("lit l'adresse de la carte ou le numéro tapé, refuse le reste", () => {
    expect(cardCodeFromQr("https://altair.paris/carte/K7QDM2XP9A")).toBe("K7QDM2XP9A");
    expect(cardCodeFromQr("k7qd-m2xp-9a")).toBe("K7QDM2XP9A");
    expect(cardCodeFromQr("https://altair.paris/tablette?code=K7PM-4QXT")).toBeNull();
    expect(cardCodeFromQr("K7QD0O1I")).toBeNull();
  });
});
