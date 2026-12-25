import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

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
