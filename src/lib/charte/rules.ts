/**
 * Charte du restaurant (Studio) : couleurs, police et logo enregistrés une fois. Depuis la v0.523 (retrait d'Affichage,
 * de Ma carte et du Calendrier marketing à la demande du porteur), seule la police par défaut reste calculée ici.
 * Fonctions pures, sans base de données.
 */
import { CUSTOM_FONTS } from "@/lib/typo/fonts";
import { isPosterFont, type PosterFont } from "@/lib/typo/rules";
import type { StudioFont } from "@/lib/studio/rules";

export type BrandKit = {
  configured: boolean;
  background: string;
  primary: string;
  text: string;
  posterFont: PosterFont;
  posterFontTitre: PosterFont | null;
  hasLogo: boolean;
};

/** Police par défaut, déduite de l'ancienne police du Studio (classique, moderne, élégant). */
export function posterFontOf(studioFont: StudioFont | string, saved?: string | null): PosterFont {
  if (saved && isPosterFont(saved)) return saved;
  if (studioFont === "elegant" && "elegante" in CUSTOM_FONTS) return "elegante" as PosterFont;
  return studioFont === "moderne" ? "moderne" : "classique";
}
