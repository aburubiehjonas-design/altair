import { describe, expect, it, vi } from "vitest";
import { rouvrirFenetre } from "@/lib/web/saisie-gardee";

/** Session expirée pendant une saisie dans une fenêtre : après la reconnexion, la fenêtre revient seule (C14-195). */
const bouton = (titre: string, visible = true) => ({
  nextElementSibling: { getAttribute: () => titre },
  getClientRects: () => (visible ? [{}] : []),
  click: vi.fn(),
});
const page = (...b: ReturnType<typeof bouton>[]) =>
  ({ querySelectorAll: () => b }) as unknown as Pick<Document, "querySelectorAll">;

describe("Fenêtre fermée par la reconnexion", () => {
  it("se rouvre par son seul bouton visible", () => {
    const [bon, cache, autre] = [bouton("Nouveau groupe"), bouton("Nouveau groupe", false), bouton("Renommer")];
    expect(rouvrirFenetre("Nouveau groupe", page(bon, cache, autre))).toBe(true);
    expect(bon.click).toHaveBeenCalledOnce();
    expect(cache.click).not.toHaveBeenCalled();
    expect(autre.click).not.toHaveBeenCalled();
  });
  it("au moindre doute, rien ne s'ouvre : la page dit quoi rouvrir", () => {
    const deux = [bouton("Renommer"), bouton("Renommer")];
    expect(rouvrirFenetre("Renommer", page(...deux))).toBe(false);
    expect(deux[0]!.click).not.toHaveBeenCalled();
    expect(rouvrirFenetre("Nouvelle catégorie", page())).toBe(false);
  });
});
