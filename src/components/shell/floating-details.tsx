"use client";
import { useEffect } from "react";
import { aRefermer, estFlottant, garderDansEcran } from "@/lib/web/volets-flottants";

/** Garde les petits volets flottants dans l'écran et les referme quand on touche ailleurs ou qu'on appuie sur Échap (la saisie qu'ils contiennent est gardée). */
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
    // « toggle » ne remonte pas : écoute à la descente.
    const placer = (d: EventTarget | null) => {
      if (!(d instanceof HTMLDetailsElement) || !d.open || !estFlottant(d, position)) return;
      for (const c of d.children) if (c instanceof HTMLElement && c.tagName !== "SUMMARY") garderDansEcran(c);
    };
    const ouvrir = (e: Event) => placer(e.target);
    // Volets ouverts avant que la page soit active (réseau lent) : personne ne les avait replacés.
    document.querySelectorAll("details[open]").forEach(placer);
    document.addEventListener("toggle", ouvrir, true);
    document.addEventListener("pointerdown", toucher);
    document.addEventListener("keydown", touche);
    return () => {
      document.removeEventListener("toggle", ouvrir, true);
      document.removeEventListener("pointerdown", toucher);
      document.removeEventListener("keydown", touche);
    };
  }, []);
  return null;
}
