/** L'endroit visé par l'adresse (« #… »), s'il est dans la page. */
export const cibleAncre = () => (window.location.hash ? document.getElementById(window.location.hash.slice(1)) : null);

/** Ouvre les parties repliées qui contiennent la cible, puis l'amène à l'écran. */
export function montreCible(cible: HTMLElement) {
  for (
    let d = cible.closest<HTMLDetailsElement>("main details:not([open])");
    d;
    d = d.parentElement?.closest<HTMLDetailsElement>("details") ?? null
  )
    d.open = true;
  cible.scrollIntoView({ block: "start" });
}
