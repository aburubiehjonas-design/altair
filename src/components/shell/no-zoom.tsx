"use client";
import { useEffect } from "react";

/**
 * Zoom impossible sur les tablettes appairées et dans les applications des stores, comme une application (v0.258 ;
 * depuis UX-14, le site et le navigateur gardent le pincement). La fenêtre y est déjà bloquée à l'échelle 1 (viewport de src/app/layout.tsx) et le double-tap désactivé en CSS
 * (`touch-action`, globals.css) ; Safari sur iPhone et iPad ignore ces réglages pour le pincement : les gestes
 * à deux doigts sont donc annulés ici. Un seul doigt (défilement, signature, glisser-déposer) n'est jamais touché.
 */
export function NoZoom() {
  useEffect(() => {
    const block = (e: Event) => e.preventDefault();
    const pinch = (e: TouchEvent) => {
      if (e.touches.length > 1) e.preventDefault();
    };
    const opts = { passive: false } as const;
    document.addEventListener("gesturestart", block, opts);
    document.addEventListener("gesturechange", block, opts);
    document.addEventListener("gestureend", block, opts);
    document.addEventListener("touchmove", pinch, opts);
    return () => {
      document.removeEventListener("gesturestart", block);
      document.removeEventListener("gesturechange", block);
      document.removeEventListener("gestureend", block);
      document.removeEventListener("touchmove", pinch);
    };
  }, []);
  return null;
}
