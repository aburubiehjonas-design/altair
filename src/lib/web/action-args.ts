/**
 * Arguments d'une action serveur (K-864, v0.872) : une action est une adresse publique que n'importe quel compte connecté
 * peut appeler à la main avec d'autres arguments que ceux du formulaire (texte au lieu de FormData, objet au lieu d'un
 * identifiant). Sans garde, la lecture d'un champ levait une `TypeError` (erreur 500 inscrite au journal et à Sentry).
 * Chaque action ramène ses arguments au type attendu en première ligne : un formulaire vide ou un texte vide, que la
 * validation habituelle refuse avec son message.
 *
 * Ces gardes sont posées par `scripts/gardes-actions.mjs` et contrôlées par le test actions-arguments.
 */

/** Le formulaire reçu, ou un formulaire vide si l'appel n'en contient pas. */
export function asForm(value: unknown): FormData {
  return value instanceof FormData ? value : new FormData();
}

/** Le texte reçu, ou un texte vide. */
export function asText(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** Le texte reçu, ou `undefined` (paramètre facultatif). */
export function asOptionalText(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/** Une liste de textes : les éléments qui ne sont pas du texte sont retirés. */
export function asTexts(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

/** Un nombre fini, ou `NaN` (que les validations numériques refusent déjà). */
export function asNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : Number.NaN;
}

/** Un booléen strict : tout ce qui n'est pas `true` vaut `false`. */
export function asBoolean(value: unknown): boolean {
  return value === true;
}
