"use client";
import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { apresImage } from "@/lib/web/apres-image";

/**
 * Zones qui défilent atteignables au clavier (UX-15, audit UX v0.462, WCAG 2.1.1) : un tableau large dans une zone
 * `overflow-x-auto` (ou un tableau tableClass au téléphone) sans lien ni bouton ne pouvait pas défiler sans souris. Seules les zones qui débordent vraiment
 * et ne contiennent rien de focalisable reçoivent tabIndex 0, role « region » et un nom ; recalculé à chaque page et
 * redimensionnement. Une zone déjà nommée dans le code (planning) n'est pas touchée.
 */
export function ScrollRegions() {
  const path = usePathname();
  useEffect(() => {
    // Chargé après l'affichage : l'ouverture de la page n'attend pas ce code.
    const run = () =>
      void import("@/lib/web/scroll-regions").then(
        (m) => m.markScrollRegions(),
        () => undefined,
      );
    // Une fois la page dessinée : ses tailles sont alors connues, les lire ne coûte rien.
    const annule = apresImage(run);
    const t = window.setTimeout(run, 600);
    let frame = 0;
    const onResize = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(run);
    };
    window.addEventListener("resize", onResize);
    // Un repli ouvert après coup peut contenir une zone qui défile (journal d'activité).
    document.addEventListener("toggle", onResize, true);
    return () => {
      annule();
      window.clearTimeout(t);
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", onResize);
      document.removeEventListener("toggle", onResize, true);
    };
  }, [path]);
  return null;
}
