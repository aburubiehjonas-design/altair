"use client";
import { useEffect } from "react";

/** Barre collée (menu du téléphone, panier, « Enregistrer ») qui contient ce point de l'écran. */
function barreAu(x: number, y: number, champ: Element): HTMLElement | null {
  let e = document.elementFromPoint(x, y) as HTMLElement | null;
  if (!e || champ.contains(e) || e.contains(champ)) return null;
  for (; e && e !== document.body; e = e.parentElement)
    if (/^(fixed|sticky)$/.test(getComputedStyle(e).position)) return e.contains(champ) ? null : e;
  return null;
}

/**
 * Passer au champ suivant (touche « Suivant » ou Tab) : une zone de texte ou un bouton pouvait se retrouver sous la barre
 * du bas, et la personne écrivait sans voir ce qu'elle tape. La page monte juste assez pour le montrer.
 */
export function FocusOnScreen() {
  useEffect(() => {
    let frame = 0;
    const focus = (ev: FocusEvent) => {
      const el = ev.target;
      if (!(el instanceof HTMLElement) || !el.closest("main") || el.closest("dialog,[role=dialog]")) return;
      if (!el.matches(":focus-visible")) return;
      cancelAnimationFrame(frame);
      // Après le défilement du navigateur lui-même.
      frame = requestAnimationFrame(() => {
        const r = el.getBoundingClientRect();
        if (r.top < window.innerHeight / 2 || r.top >= window.innerHeight) return;
        const barre = barreAu(r.left + Math.min(r.width / 2, 24), r.top + Math.min(r.height / 2, 24), el);
        if (!barre) return;
        const montre = r.top + Math.min(r.height, 120) + 12 - barre.getBoundingClientRect().top;
        if (montre > 0) window.scrollBy({ top: montre, behavior: "instant" });
      });
    };
    document.addEventListener("focusin", focus);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("focusin", focus);
    };
  }, []);
  return null;
}
