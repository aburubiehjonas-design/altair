export const PHOTO_REFUSEE =
  "L'appareil photo ne s'est pas ouvert. Autorisez-le : Réglages du téléphone, cette application, Autorisations, Appareil photo.";

/**
 * Appli Android : quand la personne a refusé l'appareil photo, le téléphone rend « annulé » sans jamais l'ouvrir. L'appareil
 * photo, lui, passe toujours devant la page : une annulation alors que la page n'a pas quitté l'écran est donc un refus.
 */
export function suivreAppareilPhoto(champ: EventTarget, dire: (refuse: boolean) => void, page: Document = document) {
  let cache = false;
  const debut = () => {
    cache = false;
  };
  const vue = () => {
    if (page.visibilityState === "hidden") cache = true;
  };
  const annule = () => dire(!cache);
  const pris = () => dire(false);
  champ.addEventListener("click", debut);
  champ.addEventListener("cancel", annule);
  champ.addEventListener("change", pris);
  page.addEventListener("visibilitychange", vue);
  return () => {
    champ.removeEventListener("click", debut);
    champ.removeEventListener("cancel", annule);
    champ.removeEventListener("change", pris);
    page.removeEventListener("visibilitychange", vue);
  };
}
