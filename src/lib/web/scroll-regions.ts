const FOCUSABLE = "a[href],button,input,select,textarea,summary,[tabindex]:not([tabindex='-1'])";

/** Nom lisible d'une zone qui défile : « Texte » pour un bloc de texte, sinon la légende du tableau ou le titre de section le plus proche. */
function regionName(el: HTMLElement): string {
  if (el.tagName === "PRE") return "Texte (défilement)";
  const caption = el.querySelector("caption")?.textContent?.trim();
  if (caption) return `${caption} (défilement horizontal)`;
  const section = el.closest("section, [data-section], .rounded-card, article");
  const heading = section?.querySelector("h2, h3, h4")?.textContent?.trim();
  return `${heading || "Tableau"} (défilement horizontal)`;
}

/** Recalcule quelles zones qui défilent doivent recevoir le focus (voir `ScrollRegions`). */
export function markScrollRegions() {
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
          // Un bloc de texte se répète souvent dans une page (journal) : un simple groupe, pas un repère de plus.
          if (!el.getAttribute("role")) el.setAttribute("role", el.tagName === "PRE" ? "group" : "region");
          if (!el.getAttribute("aria-label")) el.setAttribute("aria-label", regionName(el));
        }
      }
    } else if (el.dataset.scrollRegion !== undefined) {
      el.removeAttribute("tabindex");
      if (el.tagName !== "TABLE") {
        if (/^(region|group)$/.test(el.getAttribute("role") ?? "")) el.removeAttribute("role");
        el.removeAttribute("aria-label");
      }
      delete el.dataset.scrollRegion;
    }
  }
}
