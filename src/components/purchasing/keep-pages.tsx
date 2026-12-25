"use client";
import { useEffect } from "react";
import { garderPage } from "@/lib/pwa/garder-page";

/** Écrans de l'appli Commande qui se rouvrent sans réseau (`MODULE_PAGES` dans public/sw.js). */
const PAGES = ["/achats/accueil", "/achats/catalogue"];
const FRESH_MS = 30 * 60_000;
let keptAt = 0;

/**
 * Prépare l'accueil et « Commander » pour s'ouvrir sans réseau (tour 84). Le service worker ne garde que les pages demandées
 * par une adresse, une fois lui-même en place : ni la première ouverture de l'appli, ni un onglet du bas n'étaient gardés.
 */
export function KeepPurchasingPages() {
  useEffect(() => {
    if (!/\bAltairApp\//.test(navigator.userAgent)) return;
    const keep = async () => {
      if (document.visibilityState !== "visible" || Date.now() - keptAt < FRESH_MS) return;
      keptAt = Date.now();
      for (const path of PAGES)
        if (!(await garderPage(path))) {
          keptAt = 0; // réseau perdu ou session finie : nouvel essai au prochain retour dans l'appli
          return;
        }
    };
    // Après l'affichage : la page que la personne regarde passe d'abord.
    const t = setTimeout(() => void keep(), 2500);
    const back = () => void keep();
    document.addEventListener("visibilitychange", back);
    window.addEventListener("online", back);
    return () => {
      clearTimeout(t);
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("online", back);
    };
  }, []);
  return null;
}
