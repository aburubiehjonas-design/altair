import { useSyncExternalStore } from "react";

const never = () => () => {};

/**
 * Valeur connue seulement chez le visiteur (navigateur, appareil), stable pendant la visite :
 * `server` au rendu serveur et à l'hydratation, puis la valeur lue. Sans « useEffect + setState ».
 * `read` doit renvoyer une valeur simple (texte, nombre, booléen, null).
 */
export function useClientValue<T extends string | number | boolean | null>(read: () => T, server: T): T {
  return useSyncExternalStore(never, read, () => server);
}

/** Vrai quand la page tourne dans l'application installée (icône sur l'écran d'accueil). */
export function isInstalledApp(): boolean {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

const everySecond = (onChange: () => void) => {
  const t = setInterval(onChange, 1000);
  return () => clearInterval(t);
};
const thisSecond = () => Math.floor(Date.now() / 1000) * 1000;

/** Heure actuelle à la seconde (horloges de borne), `null` au rendu serveur. */
export function useNowSecond(): number | null {
  return useSyncExternalStore(everySecond, thisSecond, () => null);
}
