"use client";
import { useEffect } from "react";

/**
 * Choix des modules validé : l'écran de choix disparaît et l'accueil s'affiche à sa place. Sans ceci, le téléphone restait
 * à la hauteur du bouton « Commencer », au milieu de l'accueil (audit du 23/12, chantier 5, tour 7).
 */
export function RemonteEnHaut() {
  useEffect(() => () => window.scrollTo({ top: 0 }), []);
  return null;
}
