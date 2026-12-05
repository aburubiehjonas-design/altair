import { describe, expect, it } from "vitest";
import { DASHBOARD_BLOCKS, DASHBOARD_PRESETS, defaultSize, presetBlocks, resolveLayout, sizesFor, suggestedPreset, visibleBlocks } from "@/lib/dashboard/layouts";

describe("centre de commande par fonction", () => {
  it("sans réglage : affichage complet, widgets du jour en tête, chaque widget une fois", () => {
    const l = resolveLayout(null);
    expect(l.preset).toBe("complet");
    expect(l.blocks.map((b) => b.key).sort()).toEqual(DASHBOARD_BLOCKS.map((b) => b.key).sort());
    expect(l.blocks[0]).toEqual({ key: "ventes_jour", visible: true, size: "m" });
    expect(l.blocks.every((b) => b.visible)).toBe(true);
    // UX-003 : la fonction proposée pour le rôle s'applique tant que rien n'est enregistré.
    const chef = resolveLayout(null, suggestedPreset("chef"));
    expect(chef.preset).toBe("cuisine");
    expect(chef.blocks.filter((b) => b.visible).map((b) => b.key)).toEqual(presetBlocks("cuisine").filter((b) => b.visible).map((b) => b.key));
  });
  it("une fonction affiche ses blocs d'abord, les autres restent disponibles masqués", () => {
    const b = presetBlocks("finance");
    expect(b.slice(0, 2)).toEqual([{ key: "ventes_jour", visible: true, size: "m" }, { key: "budget", visible: true, size: "s" }]);
    expect(b.find((x) => x.key === "reservations")!.visible).toBe(false);
    expect(b).toHaveLength(DASHBOARD_BLOCKS.length);
  });
  it("réglage enregistré : blocs inconnus et doublons retirés, nouveaux blocs ajoutés", () => {
    const l = resolveLayout({ preset: "perso", blocks: [{ key: "avis", visible: true, size: "m" }, { key: "inconnu", visible: true }, { key: "avis", visible: false }, { key: "rentabilite", visible: true, size: "s" }, { key: "alertes", visible: true, size: "xxl" }] });
    expect(l.blocks[0]).toEqual({ key: "avis", visible: true, size: "m" });
    // Taille non proposée (grand bloc en petit) ou inconnue : taille par défaut.
    expect(l.blocks[1]).toEqual({ key: "rentabilite", visible: true, size: "l" });
    expect(l.blocks[2]).toEqual({ key: "alertes", visible: true, size: "s" });
    expect(l.blocks.filter((b) => b.key === "avis")).toHaveLength(1);
    expect(l.blocks.find((b) => b.key === "equipe")!.visible).toBe(false);
    expect(l.blocks).toHaveLength(DASHBOARD_BLOCKS.length);
  });
  it("widgets affichés dans l'ordre avec leur taille ; masqués et interdits sautés", () => {
    const v = visibleBlocks([{ key: "alertes", visible: true, size: "s" }, { key: "banque", visible: true, size: "m" }, { key: "rentabilite", visible: true, size: "l" }, { key: "equipe", visible: false, size: "s" }],
      (k) => k !== "banque");
    expect(v.map((b) => [b.key, b.size])).toEqual([["alertes", "s"], ["rentabilite", "l"]]);
  });
  it("tailles : grands blocs jamais en une colonne ; chaque fonction ne cite que des widgets connus, une fois", () => {
    for (const b of DASHBOARD_BLOCKS) {
      expect(sizesFor(b.key)).toContain(defaultSize(b.key));
      if (b.size === "large") expect(sizesFor(b.key)).not.toContain("s");
    }
    for (const p of DASHBOARD_PRESETS) expect(new Set(p.blocks).size, p.code).toBe(p.blocks.length);
    expect([...DASHBOARD_PRESETS.find((p) => p.code === "complet")!.blocks].sort()).toEqual(DASHBOARD_BLOCKS.map((b) => b.key).sort());
  });
  it("fonction suggérée selon le rôle", () => {
    expect(suggestedPreset("accountant")).toBe("finance");
    expect(suggestedPreset("chef")).toBe("cuisine");
    expect(suggestedPreset("viewer")).toBe("complet");
  });
  it("fonction choisie telle quelle : suit la définition actuelle (bloc ajouté depuis visible)", () => {
    const old = resolveLayout({ preset: "direction", blocks: [{ key: "factures", visible: false }, { key: "banque", visible: true }] });
    expect(old.preset).toBe("direction");
    expect(old.blocks.find((b) => b.key === "factures")?.visible).toBe(true);
  });
});
