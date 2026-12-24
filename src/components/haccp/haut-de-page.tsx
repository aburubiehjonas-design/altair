"use client";
import { useLayoutEffect } from "react";

/**
 * « Qui êtes-vous ? » remplace la page sans changer d'adresse : la position de lecture restait celle d'avant. Le titre était
 * hors de l'écran, et après un prénom touché en bas de liste l'accueil s'ouvrait au milieu (appli HACCP, tour 17).
 */
export function HautDePage() {
  useLayoutEffect(() => {
    const haut = () => window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
    haut();
    return haut;
  }, []);
  return null;
}
