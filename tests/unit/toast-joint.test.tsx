import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

// Au rendu serveur, React lit le troisième argument (vide) : ici c'est l'état courant qui compte.
vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return { ...react, useSyncExternalStore: (_: unknown, lire: () => unknown) => lire() };
});
import { ToastHost, joindreToast, showToast } from "@/components/ui/toast";

const affiche = () => /data-toast-text="([^"]*)"/.exec(renderToStaticMarkup(<ToastHost />))?.[1];

describe("Deux nouvelles en même temps dans le message du bas (audit 360°, C11-083)", () => {
  it("l'enregistrement réussi et la saisie retrouvée se lisent ensemble, dans cet ordre", () => {
    joindreToast("Ajoutée aux favoris.");
    expect(affiche()).toBe("Ajoutée aux favoris.");
    joindreToast("Votre saisie est retrouvée.");
    expect(affiche()).toBe("Ajoutée aux favoris. Votre saisie est retrouvée.");
    showToast("Votre saisie est retrouvée.");
    joindreToast("Ajoutée aux favoris.", "ok", true);
    expect(affiche()).toBe("Ajoutée aux favoris. Votre saisie est retrouvée.");
  });
});

describe("Refus pendant qu'une fenêtre est ouverte (audit 360°, C14-193)", () => {
  afterEach(() => vi.unstubAllGlobals());
  const fenetre = { nodeType: 1 };
  const avecFenetre = () => vi.stubGlobal("document", { querySelectorAll: () => [fenetre] });

  it("le message d'erreur se place dans la fenêtre, un succès reste sur la page", () => {
    avecFenetre();
    showToast("Nom enregistré.");
    expect(affiche()).toBe("Nom enregistré.");
    showToast("Pas de connexion.", "erreur");
    // Le rendu serveur refuse un portail : la preuve que le message part dans la fenêtre.
    expect(affiche).toThrow(/portal/i);
  });

  it("sans fenêtre ouverte, l'erreur reste sur la page", () => {
    vi.stubGlobal("document", { querySelectorAll: () => [] });
    showToast("Pas de connexion.", "erreur");
    expect(affiche()).toBe("Pas de connexion.");
  });
});
