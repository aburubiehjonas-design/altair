"use client";
import { useEffect } from "react";
import { aRefermer } from "@/lib/web/volets-flottants";

/** Referme les petits volets flottants quand on touche ailleurs ou qu'on appuie sur Échap (la saisie qu'ils contiennent est gardée). */
export function FloatingDetails() {
  useEffect(() => {
    const position = (e: Element) => getComputedStyle(e).position;
    const fermer = (cible: Node | null) => {
      const ouverts = [...document.querySelectorAll<HTMLDetailsElement>("details[open]")];
      const volets = aRefermer(ouverts, cible, position);
      for (const d of volets) {
        // Échap : le curseur du clavier revient sur le bouton du volet au lieu de se perdre.
        if (!cible && d.contains(document.activeElement)) d.querySelector("summary")?.focus();
        d.open = false;
      }
    };
    const toucher = (e: PointerEvent) => fermer(e.target as Node);
    const touche = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented && !document.querySelector("dialog[open]")) fermer(null);
    };
    document.addEventListener("pointerdown", toucher);
    document.addEventListener("keydown", touche);
    return () => {
      document.removeEventListener("pointerdown", toucher);
      document.removeEventListener("keydown", touche);
    };
  }, []);
  return null;
}
