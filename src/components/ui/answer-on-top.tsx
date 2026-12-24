"use client";
import { useSearchParams } from "next/navigation";
import { useLayoutEffect } from "react";

/**
 * Réponse affichée en haut de la même page (« Réception enregistrée », « Demande envoyée ») : l'adresse ne change que par
 * « ?ok=… », donc l'écran restait à la hauteur du bouton et la réponse passait inaperçue sur téléphone.
 * KeepScroll, qui rend la position de lecture après un filtre, laisse cette page en haut.
 */
export function AnswerOnTop({ answer }: { answer: string | undefined }) {
  // Deux réponses identiques de suite : `n` change, la seconde se montre aussi.
  const n = useSearchParams().get("n");
  useLayoutEffect(() => {
    if (answer && window.scrollY > 0) window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
  }, [answer, n]);
  return answer ? <span hidden data-answer-on-top /> : null;
}
