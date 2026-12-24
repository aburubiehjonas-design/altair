/**
 * Lien personnel d'un e-mail déjà parti (signer un document, choisir son mot de passe…) : la file garde le message, plus la
 * clé qui l'ouvre (C13-041). Le navigateur la lit après « jeton= » ; tout nouveau lien personnel suit cette forme.
 */
export const LINK_KEY_SQL = "([#?&]jeton=)[A-Za-z0-9_%.-]+";
export const LINK_KEY_MASK = "(masqué)";

export const maskLinkKeys = (text: string) => text.replace(new RegExp(LINK_KEY_SQL, "g"), `$1${LINK_KEY_MASK}`);
