"use client";
import { usePathname } from "next/navigation";
import { useEffect } from "react";

const FOCUSABLE = "a[href],button,input,select,textarea,summary,[tabindex]:not([tabindex='-1'])";

/** Nom lisible d'une zone qui défile : son libellé, la légende ou l'en-tête de son tableau, sinon le titre de section le plus proche. */
function regionName(el: HTMLElement): string {
  const caption = el.querySelector("caption")?.textContent?.trim();
  if (caption) return `${caption} (défilement horizontal)`;
  const section = el.closest("section, [data-section], .rounded-card, article");
  const heading = section?.querySelector("h2, h3, h4")?.textContent?.trim();
  return `${heading || "Tableau"} (défilement horizontal)`;
}

/**
 * Zones qui défilent atteignables au clavier (UX-15, audit UX v0.462, WCAG 2.1.1) : un tableau large dans une zone
 * `overflow-x-auto` (ou un tableau tableClass au téléphone) sans lien ni bouton ne pouvait pas défiler sans souris. Seules les zones qui débordent vraiment
 * et ne contiennent rien de focalisable reçoivent tabIndex 0, role « region » et un nom ; recalculé à chaque page et
 * redimensionnement. Une zone déjà nommée dans le code (planning) n'est pas touchée.
 */
export function ScrollRegions() {
  const path = usePathname();
  useEffect(() => {
    const run = () => {
      for (const el of document.querySelectorAll<HTMLElement>(
        "main [class*='overflow-x-auto'], main [class*='overflow-auto']",
      )) {
        if (el.dataset.scrollRegion === undefined && el.hasAttribute("tabindex")) continue;
        const style = getComputedStyle(el);
        const scrolls = /auto|scroll/.test(style.overflowX + style.overflowY);
        const overflows = scrolls && (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1);
        if (overflows && !el.querySelector(FOCUSABLE)) {
          if (el.dataset.scrollRegion === undefined) {
            el.dataset.scrollRegion = "";
            el.tabIndex = 0;
            // Un tableau qui défile lui-même (tableClass au téléphone) garde son rôle de tableau : seul le focus est ajouté.
            if (el.tagName !== "TABLE") {
              if (!el.getAttribute("role")) el.setAttribute("role", "region");
              if (!el.getAttribute("aria-label")) el.setAttribute("aria-label", regionName(el));
            }
          }
        } else if (el.dataset.scrollRegion !== undefined) {
          el.removeAttribute("tabindex");
          if (el.tagName !== "TABLE") {
            if (el.getAttribute("role") === "region") el.removeAttribute("role");
            el.removeAttribute("aria-label");
          }
          delete el.dataset.scrollRegion;
        }
      }
    };
    run();
    const t = window.setTimeout(run, 600);
    let frame = 0;
    const onResize = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(run);
    };
    window.addEventListener("resize", onResize);
    return () => {
      window.clearTimeout(t);
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", onResize);
    };
  }, [path]);
  return null;
}
