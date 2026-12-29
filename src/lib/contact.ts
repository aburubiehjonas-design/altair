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
 * Code postal d'un salarié : l'erreur, ou `null` (C02-302). Quatre chiffres seuls sont le plus souvent un code français avec un
 * chiffre oublié, six un chiffre en trop ; un code belge, suisse ou luxembourgeois s'écrit avec la lettre de son pays (B-1050, CH-1200, L-1009).
 */
export function postalCodeError(v: string): string | null {
  const code = v.trim();
  if (/^(?:\d{3,4}|\d{6,10})$/.test(code))
    return "Code postal : 5 chiffres en France. Pour un code étranger, mettez la lettre du pays devant (ex. B-1050, CH-1200).";
  return isPostalCodePlausible(code) ? null : "Code postal : vérifiez-le (ex. 75011).";
}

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
  const postal = v.postalCode && v.postalCode !== before.postalCode ? postalCodeError(v.postalCode) : null;
  if (postal) return postal;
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

/** Âge le plus bas d'une fiche : un stage d'observation commence au collège, à 13 ans. */
const MIN_AGE = 13;
/**
 * Date de naissance d'un salarié : l'erreur, ou `null` (C02-303). L'année en cours, une date à venir ou une année à un chiffre
 * près s'enregistraient sans un mot : la personne passait pour mineure et la déclaration d'embauche était refusée.
 */
export function birthDateError(v: string | null | undefined, today: string): string | null {
  if (!v) return null;
  if (v > today) return "Date de naissance : cette date n'est pas encore passée. Vérifiez l'année.";
  const age = Number(today.slice(0, 4)) - Number(v.slice(0, 4)) - (today.slice(5) < v.slice(5) ? 1 : 0);
  if (age >= MIN_AGE && age <= 100) return null;
  return `Date de naissance : la personne aurait ${age} an${age > 1 ? "s" : ""}. Vérifiez l'année.`;
}

/** « 2062 » pour « 2026 » : plus de `years` ans après `from`. */
const beyond = (v: string, from: string, years: number) => v > `${Number(from.slice(0, 4)) + years}${from.slice(4)}`;
const fr = (d: string) => d.split("-").reverse().join("/");

/**
 * Année d'un contrat tapée de travers (C02-304) : daté de 2062, le salarié n'était prévu nulle part et rien ne le disait ; sorti
 * en 2062, il restait dans la paie. `from` : début du contrat, une durée de plus de cinq ans n'existe pour aucun contrat à terme.
 */
export function contractYearErrors(
  v: { startDate?: string | null; endDate?: string | null },
  today: string,
): { field: "startDate" | "endDate"; message: string }[] {
  if (v.startDate && beyond(v.startDate, today, 2))
    return [{ field: "startDate", message: `Le ${fr(v.startDate)} est dans plus de deux ans : vérifiez l'année.` }];
  if (!v.endDate) return [];
  if (!beyond(v.endDate, v.startDate || today, 5)) return [];
  const after = v.startDate ? "le début du contrat" : "aujourd'hui";
  return [{ field: "endDate", message: `Le ${fr(v.endDate)} est plus de cinq ans après ${after} : vérifiez l'année.` }];
}

type FicheContact = {
  medicalVisitDate?: string | null;
  medicalVisitNextDue?: string | null;
  birthDate?: string | null;
  phone?: string | null;
  postalCode?: string | null;
  emergencyPhone?: string | null;
};
/** Un numéro complet dans la case, même suivi d'un second ou d'un prénom : le bouton « appeler » compose le bon. */
const isCallable = (v: string) => isPhoneComplete(v) || isPhoneComplete(telHref(v).slice(4));

/**
 * Naissance et coordonnées d'un salarié tapées par le responsable (C02-302, C02-303) : une erreur par case fautive. « 7501 » ou « 0612 » s'enregistraient
 * sans un mot. Une ancienne valeur laissée telle quelle ne bloque pas les autres champs.
 */
export function ficheContactErrors(
  v: FicheContact,
  before: FicheContact = {},
  today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" }),
): { field: keyof FicheContact; message: string }[] {
  const wrong = (k: "phone" | "emergencyPhone") =>
    !!v[k] && normalizePhoneLikeDb(v[k]) !== normalizePhoneLikeDb(before[k]) && !isCallable(v[k]);
  const out: { field: keyof FicheContact; message: string }[] = [];
  const birth = v.birthDate !== before.birthDate ? birthDateError(v.birthDate, today) : null;
  if (birth) out.push({ field: "birthDate", message: birth });
  if (wrong("phone"))
    out.push({
      field: "phone",
      message: "Téléphone incomplet : 10 chiffres, ou le numéro étranger avec son indicatif (ex. +32…).",
    });
  // Une « dernière visite » de l'an prochain repoussait la suivante de cinq ans, sans alerte (C02-304).
  if (v.medicalVisitDate && v.medicalVisitDate !== before.medicalVisitDate && v.medicalVisitDate > today)
    out.push({
      field: "medicalVisitDate",
      message: "Dernière visite médicale : cette date n'est pas encore passée. Vérifiez l'année.",
    });
  if (
    v.medicalVisitNextDue &&
    v.medicalVisitNextDue !== before.medicalVisitNextDue &&
    beyond(v.medicalVisitNextDue, today, 6)
  )
    out.push({
      field: "medicalVisitNextDue",
      message: `Prochaine visite médicale : le ${fr(v.medicalVisitNextDue)} est trop loin. Vérifiez l'année.`,
    });
  const postal = v.postalCode && v.postalCode !== before.postalCode ? postalCodeError(v.postalCode) : null;
  if (postal) out.push({ field: "postalCode", message: postal });
  if (wrong("emergencyPhone"))
    out.push({
      field: "emergencyPhone",
      message: "Téléphone de la personne à prévenir incomplet : 10 chiffres, ou l'indicatif du pays (ex. +32…).",
    });
  return out;
}

export function normalizeEmailLikeDb(v: string | null | undefined): string | null {
  return v && v.trim() ? v.trim().toLowerCase() : null;
}
