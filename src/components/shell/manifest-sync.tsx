"use client";
import { useEffect } from "react";

/**
 * Icône du bon module sur l'écran d'accueil (v0.253). Safari et Chrome lisent le manifeste de l'application au
 * chargement de la page : arrivé dans un module par un lien interne (ou après l'appairage d'un téléphone), le
 * manifeste lu reste celui de la page d'avant, et « Sur l'écran d'accueil » créait l'icône d'un autre module.
 * Sur téléphone et tablette, hors application installée, la page du module est donc rechargée une fois quand le
 * document a été chargé ailleurs. Rien sur ordinateur, ni dans une application déjà installée.
 */
export function ManifestSync({ prefix }: { prefix: string }) {
  useEffect(() => {
    const standalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true;
    const touch =
      /iPhone|iPad|iPod|Android/.test(navigator.userAgent) ||
      (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));
    // Navigateur piloté (tests automatiques) : rien à installer, et un rechargement couperait le parcours en cours.
    if (standalone || !touch || navigator.webdriver) return;
    const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    let first = "";
    try {
      first = nav ? new URL(nav.name).pathname : "";
    } catch {
      /* adresse illisible */
    }
    const inModule = (p: string) => p === prefix || p.startsWith(`${prefix}/`);
    if (first && !inModule(first) && inModule(window.location.pathname)) window.location.reload();
  }, [prefix]);
  return null;
}
