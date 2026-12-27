/**
 * Coordonnées (v0.461, ADR-288) : la base garde une seule forme (e-mail en minuscules, téléphone international +33612345678,
 * SIRET en chiffres seuls), imposée par le déclencheur `altair_normalize_contacts` (migration 0238). L'écran montre le
 * téléphone à la française : 06 12 34 56 78. Un numéro étranger ou non reconnu s'affiche tel qu'il est enregistré.
 */
export function formatPhone(p: string | null | undefined): string {
  if (!p) return "";
  if (/^\+33\d{9}$/.test(p)) return `0${p.slice(3)}`.replace(/(\d{2})(?=\d)/g, "$1 ");
  return p;
}

/** Même règle que le déclencheur de la base, pour comparer une saisie à une valeur enregistrée. */
export function normalizePhoneLikeDb(v: string | null | undefined): string | null {
  if (!v || !v.trim()) return null;
  const s = v.replace(/[\s.()/-]/g, "");
  if (/^0[1-9]\d{8}$/.test(s)) return `+33${s.slice(1)}`;
  if (/^\+330[1-9]\d{8}$/.test(s)) return `+33${s.slice(4)}`;
  if (/^\+[1-9]\d{7,14}$/.test(s)) return s;
  if (/^00[1-9]\d{7,14}$/.test(s)) return `+${s.slice(2)}`;
  return v.trim();
}

/**
 * Lien « appeler ». La fiche garde parfois un numéro tel qu'il a été tapé : « 01 23 45 67 89 / 06 12 34 56 78 » composait les
 * vingt chiffres, et « +33 (0)1… » un zéro de trop. Le premier numéro complet est composé ; un numéro court (112) reste tel quel.
 */
export function telHref(phone: string): string {
  const entier = normalizePhoneLikeDb(phone) ?? "";
  if (/^\+\d+$/.test(entier)) return `tel:${entier}`;
  const s = phone.replace(/\(0\)/g, "");
  const francais = /(?:^|[^\d+])(0[1-9](?:[\s.-]*\d{2}){4})(?!\d)/.exec(s)?.[1];
  const premier = francais ?? /\+?\d[\d\s.-]{6,}\d/.exec(s)?.[0] ?? s;
  return `tel:${premier.replace(/[^\d+]/g, "")}`;
}

/** Numéro complet : français (10 chiffres) ou international (+ et l'indicatif). « 12 » n'appelle personne. */
export const isPhoneComplete = (v: string) => /^\+[1-9]\d{7,14}$/.test(normalizePhoneLikeDb(v) ?? "");
/** Code postal plausible, français ou étranger : au moins un chiffre, 3 à 10 caractères. */
export const isPostalCodePlausible = (v: string) => /^(?=.*\d)[\dA-Za-z][\dA-Za-z -]{2,9}$/.test(v.trim());

/**
 * Code postal français tapé « 75 011 » ou « 75.011 », rendu « 75011 ». Sinon il s'enregistrait avec son espace : à l'écran tout
 * paraît juste, mais la déclaration d'embauche et les jours fériés ne le reconnaissaient pas. Un code étranger garde ses espaces.
 */
export const codePostalSerre = <T extends string | null | undefined>(v: T): T =>
  (v && /^\s*\d{2}[\s.]\d{3}\s*$/.test(v) ? v.replace(/[\s.]/g, "") : v) as T;

/**
 * Coordonnées tapées par le salarié : la première erreur, ou `null`. Une ancienne valeur laissée telle quelle ne bloque pas
 * l'enregistrement des autres champs.
 */
export function contactInputError(
  v: { phone?: string | null; postalCode?: string | null; emergencyPhone?: string | null },
  before: { phone?: string | null; postalCode?: string | null; emergencyPhone?: string | null } = {},
): string | null {
  const phoneWrong = (x?: string | null, old?: string | null) =>
    !!x && normalizePhoneLikeDb(x) !== normalizePhoneLikeDb(old) && !isPhoneComplete(x);
  if (phoneWrong(v.phone, before.phone))
    return "Téléphone incomplet : 10 chiffres, ou le numéro étranger avec son indicatif (ex. +32…).";
  if (v.postalCode && v.postalCode !== before.postalCode && !isPostalCodePlausible(v.postalCode))
    return "Code postal : vérifiez-le (ex. 75011).";
  if (phoneWrong(v.emergencyPhone, before.emergencyPhone))
    return "Téléphone de la personne à prévenir incomplet : 10 chiffres, ou l'indicatif du pays (ex. +32…).";
  // Le téléphone remplit parfois ce champ tout seul avec le numéro de son propriétaire.
  if (
    v.emergencyPhone &&
    normalizePhoneLikeDb(v.emergencyPhone) === normalizePhoneLikeDb(v.phone ?? before.phone) &&
    normalizePhoneLikeDb(v.emergencyPhone) !== normalizePhoneLikeDb(before.emergencyPhone)
  )
    return "Personne à prévenir : c'est votre propre numéro. Indiquez celui de la personne à appeler.";
  return null;
}

export function normalizeEmailLikeDb(v: string | null | undefined): string | null {
  return v && v.trim() ? v.trim().toLowerCase() : null;
}
