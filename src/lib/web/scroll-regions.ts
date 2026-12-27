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
 * Recalcule quelles zones qui défilent doivent recevoir le focus (voir `ScrollRegions`). Tout se mesure d'abord, tout s'écrit
 * ensuite : écrire entre deux mesures obligeait le navigateur à refaire la mise en page de tout l'écran à chaque tableau
 * (jusqu'à 200 ms à l'ouverture sur un téléphone lent, audit 360°, chantier 10, tour 59).
 */
export function markScrollRegions() {
  const zones = [
    ...document.querySelectorAll<HTMLElement>("main [class*='overflow-x-auto'], main [class*='overflow-auto']"),
  ]
    .filter((el) => el.dataset.scrollRegion !== undefined || !el.hasAttribute("tabindex"))
    .map((el) => {
      const marquee = el.dataset.scrollRegion !== undefined;
      // Sans rien mesurer : une zone qui contient un lien ou un bouton s'atteint déjà au clavier.
      if (el.querySelector(FOCUSABLE)) return { el, marquee, voulue: false };
      const style = getComputedStyle(el);
      const scrolls = /auto|scroll/.test(style.overflowX + style.overflowY);
      return {
        el,
        marquee,
        voulue: scrolls && (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1),
      };
    });
  for (const { el, marquee, voulue } of zones) {
    // Un tableau qui défile lui-même (tableClass au téléphone) garde son rôle de tableau : seul le focus est ajouté.
    const nommable = el.tagName !== "TABLE";
    if (voulue && !marquee) {
      el.dataset.scrollRegion = "";
      el.tabIndex = 0;
      if (nommable) {
        if (!el.getAttribute("role")) el.setAttribute("role", "region");
        if (!el.getAttribute("aria-label")) el.setAttribute("aria-label", regionName(el));
      }
    } else if (!voulue && marquee) {
      el.removeAttribute("tabindex");
      if (nommable) {
        if (el.getAttribute("role") === "region") el.removeAttribute("role");
        el.removeAttribute("aria-label");
      }
      delete el.dataset.scrollRegion;
    }
  }
}
