"use client";
import { useEffect } from "react";
import { STORE_APPS, storeAppAllows } from "@/lib/pwa/store-apps";

/**
 * Liens vers un autre module dans une application des stores (v0.539, audit du 17/12/2026, APP-04) : ils ouvraient
 * « Cette page appartient à un autre module ». Ils sont retirés de l'écran (bouton, carte) ou laissés en simple texte
 * dans une phrase, pour qu'aucun bouton ne mène à une impasse (règle « pas de bouton inutilisable »).
 */
export function StoreAppLinkGuard({ code }: { code: string }) {
  useEffect(() => {
    const app = STORE_APPS.find((a) => a.code === code);
    if (!app) return;
    const mark = () => {
      for (const a of document.querySelectorAll<HTMLAnchorElement>('a[href^="/"]:not([data-hors-appli])')) {
        const href = a.getAttribute("href") ?? "/";
        const path = href.split(/[?#]/)[0] || "/";
        // Fichiers (exports, PDF, images) et accueil « / » (ramené au module par le proxy) restent cliquables.
        if (path === "/" || /\.[a-z0-9]+$/i.test(path) || storeAppAllows(app, href)) continue;
        a.dataset.horsAppli = a.closest("p, li > span") ? "texte" : "masque";
      }
    };
    const block = (e: MouseEvent) => {
      if ((e.target as Element | null)?.closest?.("a[data-hors-appli]")) e.preventDefault();
    };
    mark();
    const mo = new MutationObserver(mark);
    mo.observe(document.body, { childList: true, subtree: true });
    document.addEventListener("click", block, true);
    return () => {
      mo.disconnect();
      document.removeEventListener("click", block, true);
    };
  }, [code]);
  return null;
}
