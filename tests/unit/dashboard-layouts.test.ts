import { describe, expect, it } from "vitest";
import { DASHBOARD_BLOCKS, presetBlocks, renderGroups, resolveLayout, suggestedPreset } from "@/lib/dashboard/layouts";

describe("centre de commande par fonction", () => {
  it("sans réglage : affichage complet, dans l'ordre d'origine", () => {
    const l = resolveLayout(null);
    expect(l.preset).toBe("complet");
    expect(l.blocks.map((b) => b.key)).toEqual(DASHBOARD_BLOCKS.map((b) => b.key));
    expect(l.blocks.every((b) => b.visible)).toBe(true);
    // UX-003 : la fonction proposée pour le rôle s'applique tant que rien n'est enregistré.
    const chef = resolveLayout(null, suggestedPreset("chef"));
    expect(chef.preset).toBe("cuisine");
    expect(chef.blocks.filter((b) => b.visible).map((b) => b.key)).toEqual(
      presetBlocks("cuisine")
        .filter((b) => b.visible)
        .map((b) => b.key),
    );
  });
  it("une fonction affiche ses blocs d'abord, les autres restent disponibles masqués", () => {
    const b = presetBlocks("finance");
    expect(b.slice(0, 2)).toEqual([
      { key: "rentabilite", visible: true },
      { key: "banque", visible: true },
    ]);
    expect(b.find((x) => x.key === "reservations")!.visible).toBe(false);
    expect(b).toHaveLength(DASHBOARD_BLOCKS.length);
  });
  it("réglage enregistré : blocs inconnus et doublons retirés, nouveaux blocs ajoutés", () => {
    const l = resolveLayout({
      preset: "perso",
      blocks: [
        { key: "avis", visible: true },
        { key: "inconnu", visible: true },
        { key: "avis", visible: false },
      ],
    });
    expect(l.blocks[0]).toEqual({ key: "avis", visible: true });
    expect(l.blocks.filter((b) => b.key === "avis")).toHaveLength(1);
    expect(l.blocks.find((b) => b.key === "equipe")!.visible).toBe(false);
    expect(l.blocks).toHaveLength(DASHBOARD_BLOCKS.length);
  });
  it("les tuiles consécutives forment une grille ; les blocs interdits sont sautés", () => {
    const g = renderGroups(
      [
        { key: "alertes", visible: true },
        { key: "banque", visible: true },
        { key: "rentabilite", visible: true },
        { key: "avis", visible: true },
        { key: "equipe", visible: false },
      ],
      (k) => k !== "banque",
    );
    expect(g).toEqual([
      { kind: "tiles", keys: ["alertes"] },
      { kind: "large", key: "rentabilite" },
      { kind: "tiles", keys: ["avis"] },
    ]);
  });
  it("fonction suggérée selon le rôle", () => {
    expect(suggestedPreset("accountant")).toBe("finance");
    expect(suggestedPreset("chef")).toBe("cuisine");
    expect(suggestedPreset("viewer")).toBe("complet");
  });
  it("fonction choisie telle quelle : suit la définition actuelle (bloc ajouté depuis visible)", () => {
    const old = resolveLayout({
      preset: "direction",
      blocks: [
        { key: "factures", visible: false },
        { key: "banque", visible: true },
      ],
    });
    expect(old.preset).toBe("direction");
    expect(old.blocks.find((b) => b.key === "factures")?.visible).toBe(true);
  });
});
