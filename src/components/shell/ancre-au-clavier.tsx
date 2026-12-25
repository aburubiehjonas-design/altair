"use client";
import { useEffect } from "react";
import { cibleAncre } from "@/lib/web/ancre";

/** Temps laissé à la page visée pour s'afficher. */
const ATTENTE_MS = 8000;

/**
 * Lien vers un endroit précis (« /#a-faire », « /equipe/…#dpae ») ouvert au clavier ou au lecteur d'écran (audit 360°,
 * chantier 08, tour 37). Next.js fait défiler la page mais laisse le curseur sur le lien : la touche Tab suivante ramenait
 * tout en haut. Le curseur suit maintenant jusqu'à l'endroit visé. À la souris et au doigt, rien ne change.
 */
export function AncreAuClavier() {
  useEffect(() => {
    let timer = 0;
    const arret = () => window.clearTimeout(timer);
    const clic = (e: MouseEvent) => {
      arret();
      // `detail` vaut 0 quand le clic vient d'une touche ou d'une aide technique.
      if (e.detail !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      const lien = (e.target as Element | null)?.closest?.<HTMLAnchorElement>("a[href]");
      if (!lien || !lien.hash || lien.target === "_blank" || lien.origin !== window.location.origin) return;
      const { hash, pathname } = lien;
      const fin = Date.now() + ATTENTE_MS;
      const suivre = () => {
        const actif = document.activeElement;
        // La personne est déjà passée à autre chose : on ne lui reprend pas la main.
        if (actif && actif !== document.body && actif !== lien && actif.id !== "contenu") return;
        const cible =
          window.location.hash === hash &&
          window.location.pathname === pathname &&
          !document.querySelector("dialog[open]")
            ? cibleAncre()
            : null;
        if (cible) {
          cible.focus({ preventScroll: true });
          if (document.activeElement !== cible) {
            cible.tabIndex = -1;
            cible.focus({ preventScroll: true });
          }
        } else if (Date.now() < fin) timer = window.setTimeout(suivre, 100);
      };
      timer = window.setTimeout(suivre, 100);
    };
    document.addEventListener("click", clic, true);
    return () => {
      arret();
      document.removeEventListener("click", clic, true);
    };
  }, []);
  return null;
}
