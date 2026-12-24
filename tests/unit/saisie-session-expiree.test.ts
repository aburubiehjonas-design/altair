import { describe, expect, it } from "vitest";
import { pageReturnPath } from "@/lib/notify/company-link";
import { safeReturnPath } from "@/lib/auth/return-path";
import { pageDeRetour } from "@/lib/web/saisie-gardee";

/** Session expirée pendant une saisie : elle est gardée seulement si la connexion ramène à la même page. */
describe("page où ramène la connexion", () => {
  it("reconnue avec ou sans paramètres dans l'adresse", () => {
    for (const q of [null, "?e=3629b7ff-79b6-4b64-b62f-f3b35807269e", "?q=crème"]) {
      const suite = safeReturnPath(pageReturnPath("/haccp/huiles", q));
      expect(suite).not.toBeNull();
      expect(pageDeRetour(suite)).toBe("/haccp/huiles");
    }
  });
  it("autre page, adresse abîmée ou absente : jamais confondue", () => {
    expect(pageDeRetour(pageReturnPath("/haccp", "?e=1"))).toBe("/haccp");
    expect(pageDeRetour("/notifications/ouvrir/-/-/A")).not.toBe("/haccp");
    expect(pageDeRetour(null)).toBeNull();
  });
});
