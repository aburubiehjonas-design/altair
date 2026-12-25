"use client";
/**
 * Vrai dès que l'élément est à l'écran, et pour de bon (audit 360°, chantier 10, tour 22). Une liste déroulante de 900 produits
 * n'écrit ses choix qu'à ce moment, juste après l'image qui la montre : ouvrir une fenêtre ou ajouter une ligne n'attend plus
 * que le navigateur les ait tous mis en forme. Toucher la liste ou y entrer au clavier les écrit tout de suite.
 */
import { startTransition, useEffect, useState, type RefObject } from "react";
import { flushSync } from "react-dom";

export function useSeen(ref: RefObject<HTMLElement | null>, already = false): boolean {
  const [seen, setSeen] = useState(already);
  useEffect(() => {
    const el = ref.current;
    if (seen || !el) return;
    const now = () => flushSync(() => setSeen(true));
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) startTransition(() => setSeen(true));
    });
    io.observe(el);
    el.addEventListener("pointerdown", now);
    el.addEventListener("focus", now);
    return () => {
      io.disconnect();
      el.removeEventListener("pointerdown", now);
      el.removeEventListener("focus", now);
    };
  }, [ref, seen]);
  return seen;
}
