"use client";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect } from "react";

const CHAMPS = [
  "main input[type=search]",
  "main [role=search] input:not([type=hidden])",
  "main input[placeholder^=Cherch]",
  "main input[placeholder^=Recherch]",
].join();
/** Recherche envoyée par « Entrée » : la page suivante remonte le champ. Seulement un témoin, jamais les mots cherchés. */
const TEMOIN = "altair-recherche-envoyee";

/** Lit le témoin, et l'écrit si demandé. Safari et Chrome peuvent interdire cette mémoire (« Bloquer tous les cookies ») : sans témoin, seul le champ ne remonte pas. */
function temoin(ecrit?: string): string | null {
  try {
    const lu = sessionStorage.getItem(TEMOIN);
    if (ecrit) sessionStorage.setItem(TEMOIN, ecrit);
    return lu;
  } catch {
    return null;
  }
}
function effaceTemoin() {
  try {
    sessionStorage.removeItem(TEMOIN);
  } catch {
    /* mémoire interdite : rien à effacer */
  }
}

const champ = (e: EventTarget | null) =>
  e instanceof HTMLInputElement && e.matches(CHAMPS) && !e.closest("dialog,[role=dialog]") ? e : null;
const auTelephone = () => window.matchMedia("(pointer: coarse) and (max-width: 1023px)").matches;

/** Place que prendra l'en-tête (sur la tablette, le bandeau des prénoms) une fois collé en haut, même s'il est encore sous un bandeau d'information. */
function entete(): number {
  const h = [...document.querySelectorAll<HTMLElement>("header,[data-haccp-who]")]
    .filter((e) => /^(sticky|fixed)$/.test(getComputedStyle(e).position) && !e.closest("main"))
    .map((e) => e.offsetHeight);
  return Math.max(0, ...h);
}

function monte(el: HTMLElement) {
  const dy = Math.round(el.getBoundingClientRect().top - entete() - 12);
  if (dy > 24) window.scrollBy({ top: dy, behavior: "instant" });
}

/**
 * Chercher au téléphone (audit 360°, chantier 11, lot 23) : le champ restait au milieu de l'écran et les résultats
 * s'affichaient derrière le clavier. Dès la première lettre, il monte sous l'en-tête et les résultats se lisent dessous.
 */
export function SearchOnTop() {
  const path = usePathname();
  const query = useSearchParams().toString();

  useEffect(() => {
    let rendre: (() => void) | undefined;
    // Avant React : la hauteur de la page est mesurée avec la liste entière.
    const saisie = (e: Event) => {
      const el = champ(e.target);
      const main = el?.closest("main");
      if (!el || !main || !auTelephone()) return;
      if (!rendre) {
        // Une liste filtrée raccourcit la page, qui redescendrait à chaque lettre : sa hauteur est tenue le temps de la frappe.
        const avant = main.style.minHeight;
        const place = el.getBoundingClientRect().top - main.getBoundingClientRect().top + window.innerHeight;
        main.style.minHeight = `${Math.round(Math.max(main.offsetHeight, place))}px`;
        rendre = () => {
          main.style.minHeight = avant;
          rendre = undefined;
        };
      }
      monte(el);
    };
    // Après le toucher qui ferme le clavier, pour ne pas déplacer le résultat visé sous le doigt.
    const sortie = (e: Event) => {
      const fin = rendre;
      if (fin && champ(e.target)) setTimeout(() => document.activeElement !== e.target && fin(), 500);
    };
    const envoi = (e: Event) => {
      if (!(e.target instanceof HTMLFormElement) || e.target.method !== "get" || !auTelephone()) return;
      if (e.target.querySelector(CHAMPS)) temoin(location.pathname);
    };
    document.addEventListener("input", saisie, true);
    document.addEventListener("focusout", sortie, true);
    document.addEventListener("submit", envoi, true);
    return () => {
      document.removeEventListener("input", saisie, true);
      document.removeEventListener("focusout", sortie, true);
      document.removeEventListener("submit", envoi, true);
      rendre?.();
    };
  }, []);

  useEffect(() => {
    if (temoin() !== path) return;
    effaceTemoin();
    const rempli = [...document.querySelectorAll<HTMLInputElement>(CHAMPS)].find(
      (x) => x.name && x.value && x.checkVisibility?.() !== false,
    );
    if (rempli) monte(rempli);
  }, [path, query]);
  return null;
}
