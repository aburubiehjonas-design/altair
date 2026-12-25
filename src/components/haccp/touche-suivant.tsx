"use client";
import { useEffect } from "react";

const CHAMPS =
  'input:not([type]), input[type="text"], input[type="number"], input[type="tel"], input[type="date"], input[type="time"], textarea, select';
const DEPUIS = 'input:not([type]), input[type="text"], input[type="number"], input[type="tel"]';

const visible = (e: HTMLElement) =>
  typeof e.checkVisibility === "function" ? e.checkVisibility() : e.offsetParent !== null;

/** Champ visible et modifiable qui suit dans le même formulaire ; null sur le dernier, ou hors d'une saisie (recherche). */
function suivant(ici: EventTarget | null): HTMLElement | null {
  if (!(ici instanceof HTMLInputElement) || !ici.matches(DEPUIS) || !ici.form) return null;
  if (ici.form.getAttribute("method")?.toLowerCase() === "get") return null;
  const tous = Array.from(ici.form.querySelectorAll<HTMLInputElement>(CHAMPS));
  return tous.slice(tous.indexOf(ici) + 1).find((c) => !c.disabled && !c.readOnly && visible(c)) ?? null;
}

/**
 * Appli HACCP, tour 11 : au doigt, la touche « Entrée » du clavier enregistrait la fiche dès le premier champ (étiquette sans
 * lot ni DLC, huile sans remarque, passage nuisibles sans constat), et un registre HACCP ne s'efface pas. Elle passe au champ
 * suivant, et le clavier l'annonce ; sur le dernier champ, elle enregistre comme avant. À la souris, rien ne change.
 */
export function ToucheSuivant() {
  useEffect(() => {
    if (!window.matchMedia("(pointer: coarse)").matches) return;
    const annoncer = (e: FocusEvent) => {
      if (e.target instanceof HTMLInputElement && !e.target.enterKeyHint && suivant(e.target))
        e.target.enterKeyHint = "next";
    };
    const passer = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || e.isComposing || e.defaultPrevented) return;
      const champ = suivant(e.target);
      if (!champ) return;
      e.preventDefault();
      champ.focus();
    };
    document.addEventListener("focusin", annoncer);
    document.addEventListener("keydown", passer);
    return () => {
      document.removeEventListener("focusin", annoncer);
      document.removeEventListener("keydown", passer);
    };
  }, []);
  return null;
}
