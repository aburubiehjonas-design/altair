import { describe, expect, it } from "vitest";
import { rhTabs } from "@/components/shell/tab-bar";

// Audit R-01 (v0.431) : sur téléphone, les pages RH & Planning ont leur propre barre du bas.
describe("barre du bas du module RH & Planning", () => {
  it("Planning, Pointeuse, Équipe, RH dans les pages du module", () => {
    for (const p of ["/planning", "/pointeuse/emargement", "/equipe/123", "/rh/fin-de-mois"])
      expect(rhTabs(p, { clock: true })).toEqual(["/planning", "/pointeuse", "/equipe", "/rh"]);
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

describe("barre du bas HACCP (UX-02, audit UX v0.462)", () => {
  it("gestes de terrain dans le module HACCP seulement, Relevés selon le droit de saisie", async () => {
    const { haccpTabs } = await import("@/components/shell/tab-bar");
    expect(haccpTabs("/haccp", true)).toEqual(["/haccp", "/haccp/releves", "/haccp/receptions", "/haccp/nettoyage"]);
    expect(haccpTabs("/haccp/registres", false)).toEqual(["/haccp", "/haccp/receptions", "/haccp/nettoyage"]);
    expect(haccpTabs("/haccpx", true)).toBeNull();
    expect(haccpTabs("/planning", true)).toBeNull();
    const { haccpBarApplies } = await import("@/components/shell/tab-bar");
    // Direction (raccourcis Accueil · … · HACCP) : la barre HACCP s'affiche ; la borne garde la sienne (v0.539, UI-01).
    expect(haccpBarApplies(["/", "/stocks", "/stocks/inventaires", "/achats/commandes", "/haccp"])).toBe(true);
    expect(haccpBarApplies(["/haccp", "/haccp/releves", "/service", "/maintenance/panne", "/pointeuse/borne"])).toBe(
      false,
    );
  });
});
