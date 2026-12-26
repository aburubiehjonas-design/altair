/** Mise en page d'un visuel du studio : fonction pure, une liste d'opérations de dessin (voir `rules.ts`). */
import type { Layout } from "./rules";
import { preparerToile, type LayoutInput } from "./toile";
import { dessinerAvis } from "./visuel-avis";
import { dessinerEvenement } from "./visuel-evenement";
import { dessinerMenu } from "./visuel-menu";
import { dessinerPlat } from "./visuel-plat";

/** Calcule tout le dessin d'un visuel. Les champs vides laissent place à un texte d'exemple pâle (aperçu seulement). */
export function layoutVisual({ content, ...cadre }: LayoutInput): Layout {
  const toile = preparerToile(cadre);
  const dessiner = () => {
    switch (content.template) {
      case "plat":
        return dessinerPlat(content.data, toile);
      case "menu_du_jour":
        return dessinerMenu(content.data, toile);
      case "evenement":
        return dessinerEvenement(content.data, toile);
      case "avis":
        return dessinerAvis(content.data, toile);
    }
  };
  const overflow = dessiner() ?? false;
  return { width: toile.W, height: toile.H, ops: toile.ops, overflow };
}
