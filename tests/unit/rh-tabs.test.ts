import { describe, expect, it } from "vitest";
import { rhTabs } from "@/components/shell/tab-bar";

// Audit R-01 (v0.431) : sur téléphone, les pages RH & Planning ont leur propre barre du bas.
describe("barre du bas du module RH & Planning", () => {
  it("Planning, Pointeuse, Équipe, RH dans les pages du module", () => {
    for (const p of ["/planning", "/pointeuse/emargement", "/equipe/123", "/rh/fin-de-mois"]) expect(rhTabs(p, { clock: true })).toEqual(["/planning", "/pointeuse", "/equipe", "/rh"]);
  });
  it("sans la pointeuse si le rôle ne la voit pas", () => {
    expect(rhTabs("/planning", { clock: false })).toEqual(["/planning", "/equipe", "/rh"]);
  });
  it("rien hors du module ni sans droit sur l'équipe", () => {
    expect(rhTabs("/haccp", { clock: true })).toBeNull();
    expect(rhTabs("/rhum", { clock: true })).toBeNull();
    expect(rhTabs("/planning", null)).toBeNull();
  });
});
