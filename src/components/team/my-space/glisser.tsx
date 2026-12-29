"use client";
import { useEffect } from "react";
import { swipeOf } from "@/lib/web/glisser";

/**
 * Glisser vers la gauche ou la droite pour changer de semaine ou de mois (tour 208) : les flèches sont en haut de l'écran, hors de
 * portée du pouce. Le geste touche le même lien que la flèche : copie gardée sans réseau et retour en arrière compris.
 */
export function Glisser({ before, after }: { /** Nom des deux flèches. */ before: string; after: string }) {
  useEffect(() => {
    let from: { x: number; y: number; at: number } | null = null;
    const start = (e: TouchEvent) => {
      const t = e.touches[0],
        el = e.target instanceof Element ? e.target : null;
      // Un champ, une signature, une fenêtre ou un tableau qui défile gardent leur propre geste.
      const taken = el?.closest(
        "input, textarea, select, canvas, dialog[open], [role=dialog], [class*=overflow-x-auto]",
      );
      from = e.touches.length === 1 && t && !taken ? { x: t.clientX, y: t.clientY, at: e.timeStamp } : null;
    };
    const end = (e: TouchEvent) => {
      const t = e.changedTouches[0];
      const way =
        from && t
          ? swipeOf(from, { x: t.clientX, y: t.clientY, at: e.timeStamp }, document.documentElement.clientWidth)
          : null;
      from = null;
      if (!way || window.getSelection()?.toString() || (window.visualViewport?.scale ?? 1) > 1.05) return;
      document.querySelector<HTMLAnchorElement>(`main a[aria-label="${way === "after" ? after : before}"]`)?.click();
    };
    const drop = () => (from = null);
    document.addEventListener("touchstart", start, { passive: true });
    document.addEventListener("touchend", end, { passive: true });
    document.addEventListener("touchcancel", drop, { passive: true });
    return () => {
      document.removeEventListener("touchstart", start);
      document.removeEventListener("touchend", end);
      document.removeEventListener("touchcancel", drop);
    };
  }, [before, after]);
  return null;
}
