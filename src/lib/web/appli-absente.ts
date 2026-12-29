/**
 * Une autre appli (Brother Smooth Print) ouverte par un lien : quand elle n'est pas installée, l'appareil ne dit rien et
 * l'écran annonce une étiquette imprimée (appli HACCP, tour 212). Si elle s'ouvre, ALTAIR passe derrière et la page est
 * masquée ; si la page reste devant tout ce temps, `rien` est appelé.
 */
export function siRienNeSOuvre(rien: () => void, attente = 4000): void {
  const fini = () => {
    clearTimeout(minuterie);
    document.removeEventListener("visibilitychange", cache);
  };
  const cache = () => {
    if (document.visibilityState === "hidden") fini();
  };
  const minuterie = setTimeout(() => {
    fini();
    if (document.visibilityState !== "hidden") rien();
  }, attente);
  document.addEventListener("visibilitychange", cache);
}
