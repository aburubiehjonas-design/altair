"use client";
import { useEffect } from "react";

/**
 * Lien vers un endroit précis (« /#a-faire », « /equipe/…#dpae ») ouvert au clavier ou au lecteur d'écran (audit 360°,
 * chantier 08, tour 37). Next.js fait défiler la page mais laisse le curseur sur le lien : la touche Tab suivante ramenait
 * tout en haut. Le curseur suit maintenant jusqu'à l'endroit visé. À la souris et au doigt, rien ne change.
 */
export function AncreAuClavier() {
  useEffect(() => {
    const clic = (e: MouseEvent) => {
      // `detail` vaut 0 quand le clic vient d'une touche ou d'une aide technique.
      if (e.detail || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const lien = (e.target as Element).closest<HTMLAnchorElement>("a[href*='#']");
      if (!lien?.hash || lien.target || lien.origin !== location.origin) return;
      const { hash, pathname } = lien;
      // Hors ligne : le lien garde son effet habituel.
      import("@/lib/web/suivre-ancre").then((m) => m.suivreAncre(lien, hash, pathname)).catch(() => {});
    };
    document.addEventListener("click", clic, true);
    return () => document.removeEventListener("click", clic, true);
  }, []);
  return null;
}
