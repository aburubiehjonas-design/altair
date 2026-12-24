"use client";
import { useEffect } from "react";
import { chiffresLatins } from "@/lib/format/nombre-saisi";

const NOMBRES = 'input[inputmode="decimal"], input[inputmode="numeric"], input[type="tel"]';

/**
 * Appli HACCP, tour 36 : un clavier réglé en arabe, en bengali ou en chinois tape « ٣٫٥ ». Le champ de température restait
 * vide sans rien dire, les autres nombres étaient refusés. Dans les champs de nombres, chaque chiffre est remplacé pendant la
 * frappe par son chiffre latin. Écouté avant React (capture) : les formulaires reçoivent directement la bonne valeur.
 */
export function ChiffresLatins() {
  useEffect(() => {
    // Accesseur d'origine : React garde l'ancienne valeur en mémoire et voit donc bien un changement.
    const poser = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    const convertir = (champ: EventTarget | null): champ is HTMLInputElement => {
      if (!poser || !(champ instanceof HTMLInputElement) || !champ.matches(NOMBRES)) return false;
      const latin = chiffresLatins(champ.value);
      if (latin === champ.value) return false;
      const [debut, fin] = [champ.selectionStart, champ.selectionEnd];
      poser.call(champ, latin);
      champ.setSelectionRange(debut, fin);
      return true;
    };
    const frappe = (e: Event) => {
      if (!(e instanceof InputEvent && e.isComposing)) convertir(e.target);
    };
    // Mot en cours de composition (claviers Android) : converti à la fin, puis annoncé au formulaire.
    const fini = (e: Event) => {
      const champ = e.target;
      if (convertir(champ)) champ.dispatchEvent(new Event("input", { bubbles: true }));
    };
    document.addEventListener("input", frappe, true);
    document.addEventListener("compositionend", fini, true);
    return () => {
      document.removeEventListener("input", frappe, true);
      document.removeEventListener("compositionend", fini, true);
    };
  }, []);
  return null;
}
