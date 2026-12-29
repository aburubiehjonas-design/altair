import { expect, it } from "vitest";
import { phraseTapee } from "@/lib/haccp/phrase-tapee";

it("un texte tapé suivi d'une autre phrase finit par un seul point (tour 208)", () => {
  expect(phraseTapee("Listeria sur la planche")).toBe("Listeria sur la planche.");
  expect(phraseTapee("Produits jetés. ")).toBe("Produits jetés.");
  expect(phraseTapee("Jeté !")).toBe("Jeté !");
  expect(phraseTapee("voir le mail (« relevé »)")).toBe("voir le mail (« relevé »).");
  // Le texte tapé reste entier : un double envoi se reconnaît en le cherchant dans l'écart.
  expect(phraseTapee("Poulet, riz...")).toContain("Poulet, riz...");
});
