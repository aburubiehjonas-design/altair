"use client";
import { useEffect } from "react";
import { STORE_APPS, desktopPageUrl, storeAppAllows, storeAppDesktopOnly } from "@/lib/pwa/store-apps";

/**
 * Liens vers un autre module dans une application des stores (v0.539, audit du 17/12/2026, APP-04) : ils ouvraient
 * « Cette page appartient à un autre module ». Ils sont retirés de l'écran (bouton, carte) ou laissés en simple texte
 * dans une phrase, pour qu'aucun bouton ne mène à une impasse (règle « pas de bouton inutilisable »).
 * v0.684.0 : une page du module gardée pour l'ordinateur (`desktop`) disparaît des onglets et menus ; ailleurs, son lien
 * ouvre « À faire sur ordinateur », qui donne son adresse.
 * Appli HACCP, tour 85 : un lien marqué `data-par-le-site` est la seule façon de faire ce que l'écran demande (« Donnée
 * manquante : complétez… »). Il reste affiché et ouvre « /hors-application », qui propose la page dans le navigateur.
 */
export function StoreAppLinkGuard({ code }: { code: string }) {
  useEffect(() => {
    const app = STORE_APPS.find((a) => a.code === code);
    if (!app) return;
    const mark = () => {
      for (const a of document.querySelectorAll<HTMLAnchorElement>(
        'a[href^="/"]:not([data-hors-appli], [data-par-le-site])',
      )) {
        const href = a.getAttribute("href") ?? "/";
        const path = href.split(/[?#]/)[0] || "/";
        // Fichiers (exports, PDF, images) et accueil « / » (ramené au module par le proxy) restent cliquables.
        if (path === "/" || /\.[a-z0-9]+$/i.test(path) || storeAppAllows(app, href)) continue;
        if (storeAppDesktopOnly(app, path)) {
          if (a.closest("nav")) a.dataset.horsAppli = "masque";
          else a.dataset.surOrdinateur = desktopPageUrl(path);
          continue;
        }
        a.dataset.horsAppli = a.closest("p, li > span") ? "texte" : "masque";
      }
    };
    const block = (e: MouseEvent) => {
      const t = e.target as Element | null;
      if (t?.closest?.("a[data-hors-appli]")) e.preventDefault();
      const desk = t?.closest?.<HTMLAnchorElement>("a[data-sur-ordinateur]");
      if (desk) {
        e.preventDefault();
        e.stopPropagation();
        window.location.assign(desk.dataset.surOrdinateur!);
      }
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
