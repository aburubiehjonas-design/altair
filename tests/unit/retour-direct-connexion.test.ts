import { describe, expect, it } from "vitest";
import { companyReturnPath, directReturn, pageReturnPath } from "@/lib/notify/company-link";

describe("retour après connexion (appli Planning, tour 41)", () => {
  it("ouvre directement la page demandée, avec ses paramètres", () => {
    const back = pageReturnPath("/mon-planning/heures", "mois=2026-11");
    expect(back).toMatch(/^\/notifications\/ouvrir\//);
    expect(directReturn(back)).toBe("/mon-planning/heures?mois=2026-11");
    expect(directReturn("/mon-planning")).toBe("/mon-planning");
    expect(directReturn(null)).toBeNull();
  });

  it("garde le détour quand il faut changer de société ou marquer l'alerte comme lue", () => {
    const org = "11111111-2222-4333-8444-555555555555";
    const societe = companyReturnPath(org, "/mon-planning?date=2026-12-21")!;
    expect(directReturn(societe)).toBe(societe);
    const alerte = companyReturnPath(null, "/mon-planning", org)!;
    expect(directReturn(alerte)).toBe(alerte);
  });

  it("n'ouvre jamais un autre site", () => {
    for (const vers of [
      "https://exemple.invalid/x",
      "//exemple.invalid",
      "/\\exemple.invalid",
      "javascript:alert(1)",
    ]) {
      const to = directReturn(`/notifications/ouvrir/-/-/${Buffer.from(vers).toString("base64url")}`)!;
      expect(to).toMatch(/^\/(?![/\\])/);
      expect(to).not.toContain("exemple.invalid");
    }
  });
});
