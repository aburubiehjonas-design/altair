import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// Au rendu serveur, React lit le troisième argument (vide) : ici c'est l'état courant qui compte.
vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return { ...react, useSyncExternalStore: (_: unknown, lire: () => unknown) => lire() };
});
import { showFormMessage } from "@/components/ui/kept-submit";
import { Alert } from "@/components/ui/primitives";
import { showToast, ToastHost } from "@/components/ui/toast";

/** Appli HACCP, tour 192 : au téléphone, « 70,0 » finissait une ligne et « °C : » commençait la suivante. */
describe("messages après un enregistrement", () => {
  const texte = "Refroidissement démarré à 70,0 °C : ajoutez les points.";
  it("le nombre, son unité et le signe qui suit restent ensemble", () => {
    expect(renderToStaticMarkup(<Alert tone="success" title={texte} />)).toContain("70,0\u00a0°C\u00a0: ajoutez");
  });
  it("même chose dans le message du bas de l'écran", () => {
    showToast(texte);
    expect(renderToStaticMarkup(<ToastHost />)).toContain("70,0\u00a0°C\u00a0: ajoutez");
  });
  it("la page retrouve encore le message pour le montrer au téléphone", () => {
    const boite = {
      textContent: "Refroidissement démarré à 70,0\u00a0°C\u00a0: ajoutez les points.",
      style: {},
      scrollIntoView: vi.fn(),
    };
    showFormMessage({ querySelectorAll: () => [boite] } as never, texte);
    expect(boite.scrollIntoView).toHaveBeenCalled();
  });
});
