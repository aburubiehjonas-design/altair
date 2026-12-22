"use client";
import { useLayoutEffect } from "react";

/** Sélecteur témoin écrit dans site-tailwind.css : il désigne la feuille du site parmi celles de la page. */
export const SITE_SHEET_MARK = ".feuille-site-altair";

function setSiteSheets(disabled: boolean) {
  for (const sheet of document.styleSheets) {
    try {
      if ([...sheet.cssRules].some((r) => (r as CSSStyleRule).selectorText === SITE_SHEET_MARK))
        sheet.disabled = disabled;
    } catch {
      /* feuille d'une autre origine (extension du navigateur) : illisible, jamais la nôtre */
    }
  }
}

/**
 * La feuille du site public ne sert que sur le site (v0.798.2). Next garde les feuilles déjà chargées quand on change de page
 * sans rechargement : après une déconnexion (retour au site) puis une connexion, celle du site restait la dernière et ses
 * règles passaient devant celles de l'application (tiroir du téléphone affiché sur l'ordinateur, page vide). Elle est coupée
 * en quittant le site et rallumée en y revenant.
 */
export function SiteStylesheet() {
  useLayoutEffect(() => {
    setSiteSheets(false);
    return () => setSiteSheets(true);
  }, []);
  return null;
}
