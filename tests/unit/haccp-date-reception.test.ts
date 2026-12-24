import { describe, expect, it } from "vitest";
import { receptionExpirySchema } from "@/lib/services/haccp/stock-expiry";

describe("Date limite saisie à la réception d'une commande (C01-127)", () => {
  it("un jour qui n'existe pas est refusé avec une phrase claire, avant la base", () => {
    const r = receptionExpirySchema.safeParse({ expiresOn: "2027-02-31" });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.message).toMatch(/Date limite incomplète/);
  });
  it("une vraie date ou une date vide passe", () => {
    expect(receptionExpirySchema.parse({ expiresOn: "2027-02-28" }).expiresOn).toBe("2027-02-28");
    expect(receptionExpirySchema.parse({ expiresOn: "" }).expiresOn).toBeNull();
  });
});
