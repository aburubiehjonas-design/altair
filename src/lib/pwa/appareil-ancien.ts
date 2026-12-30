/**
 * Téléphone trop ancien pour l'affichage d'ALTAIR (appli Planning, tour 221). Vu dans un vrai Chrome 90 : la page arrive sans
 * aucune mise en forme, et rien ne disait quoi faire. Un téléphone Android 9 reste bon tant que ses mises à jour du Play Store
 * passent : c'est Chrome, ou « Android System WebView », qui affiche l'application.
 */
export type OldDevice = "android" | "ios" | "navigateur";

/** En dessous, aucune feuille de style n'est lue. À partir de 99 (vérifié avec un vrai Chrome 100), l'application s'affiche bien. */
const MIN_CHROME = 99;
const MIN_IOS = 15.4;

export function oldDevice(ua: string | null): OldDevice | null {
  if (!ua) return null;
  const ios = /(?:iPhone|iPad|iPod).* OS (\d+)_(\d+)/.exec(ua);
  if (ios) return Number(`${ios[1]}.${ios[2]}`) < MIN_IOS ? "ios" : null;
  const chrome = /\bChrome\/(\d+)\./.exec(ua);
  if (!chrome || Number(chrome[1]) >= MIN_CHROME) return null;
  return /Android/.test(ua) ? "android" : "navigateur";
}
