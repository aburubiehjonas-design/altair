import { describe, expect, it } from "vitest";
import { PermissionDeniedError, estRefusDeDroit } from "@/lib/auth/permissions";

// Audit 360°, chantier 03 (C03-338) : « Permission requise : stock.manage » s'affichait tel quel au restaurateur.
describe("refus faute de droit", () => {
  it("se lit sans nom technique, que le code garde pour lui", () => {
    const e = new PermissionDeniedError("stock.manage");
    expect(e.message).toBe("Votre accès ne permet pas cette action. Demandez à la direction.");
    expect(e.permission).toBe("stock.manage");
    expect(estRefusDeDroit(e)).toBe(true);
    expect(new PermissionDeniedError("establishment").message).toBe("Accès refusé à cet établissement.");
  });
});
