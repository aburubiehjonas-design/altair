/**
 * Arguments d'une action serveur (K-864, v0.872) : une action est une adresse publique que n'importe quel compte connecté
 * peut appeler à la main avec d'autres arguments que ceux du formulaire (texte au lieu de FormData, objet au lieu d'un
 * identifiant). Sans garde, la lecture d'un champ levait une `TypeError` (erreur 500 inscrite au journal et à Sentry).
 * Chaque action ramène ses arguments au type attendu en première ligne : un formulaire vide ou un texte vide, que la
 * validation habituelle refuse avec son message.
 *
 * Ces gardes sont posées par `scripts/gardes-actions.mjs` et contrôlées par le test actions-arguments.
 */

/**
 * Caractères invisibles ramenés par un copier-coller (audit du 23/12, tour 32) : Contacts d'Apple et WhatsApp entourent un
 * numéro de marques de sens de lecture, une page web glisse des espaces de largeur nulle dans une adresse. À l'écran tout paraît
 * juste, mais l'adresse est refusée et le client n'est plus retrouvé. Les liants des emojis et du persan (U+200C, U+200D) restent.
 * Le caractère nul (U+0000, texte copié d'un PDF) part aussi : la base le refuse, et tout l'enregistrement échouait.
 */
const INVISIBLE = /[\u0000\u00AD\u200B\u200E\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/g;
/** Le mot de passe d'une personne se compare au signe près : jamais retouché (celui d'une application, copié-collé, l'est). */
const SECRET = /^(?!appPassword$).*pass/i;

export const withoutInvisible = (s: string): string => s.replace(INVISIBLE, "");

/** Le formulaire reçu, sans caractères invisibles, ou un formulaire vide si l'appel n'en contient pas. */
export function asForm(value: unknown): FormData {
  if (!(value instanceof FormData)) return new FormData();
  const entries = [...value.entries()];
  if (!entries.some(([k, v]) => typeof v === "string" && !SECRET.test(k) && withoutInvisible(v) !== v)) return value;
  const clean = new FormData();
  for (const [k, v] of entries)
    if (typeof v !== "string") clean.append(k, v, v.name);
    else clean.append(k, SECRET.test(k) ? v : withoutInvisible(v));
  return clean;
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
