"use client";
import { useLayoutEffect } from "react";

/**
 * Réponse affichée en haut de la même page (« Réception enregistrée », « Demande envoyée ») : l'adresse ne change que par
 * « ?ok=… », donc l'écran restait à la hauteur du bouton et la réponse passait inaperçue sur téléphone.
 */
export function AnswerOnTop({ answer }: { answer: string | undefined }) {
  useLayoutEffect(() => {
    if (answer && window.scrollY > 0) window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
  }, [answer]);
  return null;
}
