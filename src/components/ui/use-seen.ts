"use client";
/**
 * Vrai dès que l'élément est à l'écran, et pour de bon (audit 360°, chantier 10, tour 22). Une liste déroulante de 900 produits
 * n'écrit ses choix qu'à ce moment, juste après l'image qui la montre : ouvrir une fenêtre ou ajouter une ligne n'attend plus
 * que le navigateur les ait tous mis en forme. Une ligne qui ne fait que passer pendant qu'on défile n'écrit rien (C10-113) :
 * 250 choix par ligne saccadaient le défilement. Toucher la liste ou y entrer au clavier les écrit tout de suite.
 */
import { startTransition, useEffect, useState, type RefObject } from "react";
import { flushSync } from "react-dom";

/** Rien n'a défilé depuis ce temps-là : la personne s'est arrêtée. */
const ARRET = 200;
let defile = -ARRET;
let ecoute = false;
/** Un seul écouteur pour toutes les listes de la page, zones qui défilent comprises. */
function suivreDefilement() {
  if (ecoute) return;
  ecoute = true;
  document.addEventListener("scroll", () => (defile = performance.now()), { capture: true, passive: true });
}

export function useSeen(ref: RefObject<HTMLElement | null>, already = false): boolean {
  const [seen, setSeen] = useState(already);
  useEffect(() => {
    const el = ref.current;
    if (seen || !el) return;
    const now = () => flushSync(() => setSeen(true));
    suivreDefilement();
    let arret: ReturnType<typeof setTimeout> | undefined;
    const ecrire = () => {
      const reste = defile + ARRET - performance.now();
      if (reste > 0) arret = setTimeout(ecrire, reste);
      else startTransition(() => setSeen(true));
    };
    const io = new IntersectionObserver((entries) => {
      clearTimeout(arret);
      if (entries.at(-1)?.isIntersecting) arret = setTimeout(ecrire, 0);
    });
    io.observe(el);
    el.addEventListener("pointerdown", now);
    el.addEventListener("focus", now);
    return () => {
      io.disconnect();
      clearTimeout(arret);
      el.removeEventListener("pointerdown", now);
      el.removeEventListener("focus", now);
    };
  }, [ref, seen]);
  return seen;
}
