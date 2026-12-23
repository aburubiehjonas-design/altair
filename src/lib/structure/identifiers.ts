/**
 * Identifiants d'un établissement : SIRET, code APE (NAF rév. 2) et convention collective (IDCC).
 * Contrôles de forme uniquement : ALTAIR ne consulte pas le répertoire Sirene (aucun appel externe).
 * Un SIRET bien formé n'est donc pas la preuve que l'établissement existe ou est actif.
 */
import { z } from "zod";

/** Retire espaces, points et tirets ; null si vide. */
export const compactDigits = (v: string | null | undefined) => {
  const s = (v ?? "").replace(/[\s.\- ]/g, "");
  return s || null;
};

function luhnSum(digits: string): number {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let n = digits.charCodeAt(digits.length - 1 - i) - 48;
    if (i % 2 === 1) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
  }
  return sum;
}

/** SIREN de La Poste : ses établissements suivent une règle propre (somme des chiffres multiple de 5), documentée par l'INSEE. */
const LA_POSTE_SIREN = "356000000";

/** SIRET : 14 chiffres et clé de Luhn (exception La Poste). */
export function isValidSiret(raw: string | null | undefined): boolean {
  const v = compactDigits(raw);
  if (!v || !/^\d{14}$/.test(v)) return false;
  if (luhnSum(v) % 10 === 0) return true;
  if (v.startsWith(LA_POSTE_SIREN)) return [...v].reduce((a, c) => a + Number(c), 0) % 5 === 0;
  return false;
}

/** SIREN : 9 chiffres et clé de Luhn. */
export function isValidSiren(raw: string | null | undefined): boolean {
  const v = compactDigits(raw);
  return !!v && /^\d{9}$/.test(v) && (luhnSum(v) % 10 === 0 || v === LA_POSTE_SIREN);
}

/** Message d'erreur précis pour un SIRET saisi (null = valide). */
export function siretError(raw: string | null | undefined): string | null {
  const v = compactDigits(raw);
  if (!v) return null;
  if (!/^\d+$/.test(v)) return "SIRET : chiffres uniquement (14 chiffres).";
  if (v.length !== 14) return `SIRET : 14 chiffres attendus (${v.length} saisi${v.length > 1 ? "s" : ""}).`;
  return isValidSiret(v)
    ? null
    : "SIRET invalide : la clé de contrôle ne correspond pas (vérifiez une faute de frappe).";
}

/**
 * Code APE au format officiel NN.NNL (ex. 56.10A). Accepte « 5610a », « 56 10 A », « 56.10A ».
 * Renvoie null si la saisie n'a pas la bonne forme.
 */
export function normalizeApe(raw: string | null | undefined): string | null {
  const v = (raw ?? "").replace(/[\s.]/g, "").toUpperCase();
  const m = /^(\d{2})(\d{2})([A-Z])$/.exec(v);
  return m ? `${m[1]}.${m[2]}${m[3]}` : null;
}
export const isValidApe = (raw: string | null | undefined) => normalizeApe(raw) !== null;

/**
 * Codes APE fréquents en restauration. Aide à la saisie seulement. NAF rév. 2 jusqu'au 31/12/2026, puis NAF 2025 donnée par
 * Sirene à partir de janvier 2027 (table de correspondance Insee, relue le 23/12/2026) : les deux listes sont proposées.
 */
export const COMMON_APE = [
  { code: "56.10A", label: "Restauration traditionnelle" },
  { code: "56.10B", label: "Cafétérias et autres libres-services" },
  { code: "56.10C", label: "Restauration de type rapide" },
  { code: "56.21Z", label: "Services des traiteurs" },
  { code: "56.30Z", label: "Débits de boissons" },
  { code: "56.11G", label: "Restauration traditionnelle (code 2027)" },
  { code: "56.11H", label: "Cafétérias et autres libres-services (code 2027)" },
  { code: "56.11J", label: "Restauration de type rapide (code 2027)" },
  { code: "56.12Y", label: "Restauration mobile (code 2027)" },
  { code: "56.21Y", label: "Traiteur événementiel (code 2027)" },
  { code: "56.30Y", label: "Débit de boissons (code 2027)" },
] as const;

/**
 * Conventions collectives proposées. Le choix reste celui du restaurateur :
 * ALTAIR ne détermine pas la convention applicable (à confirmer avec l'expert-comptable).
 */
export const IDCC_OPTIONS = [
  { code: "1979", label: "Hôtels, cafés, restaurants (HCR)" },
  { code: "1501", label: "Restauration rapide" },
] as const;
export const IDCC_DISCLAIMER =
  "À confirmer avec votre expert-comptable : ALTAIR enregistre votre choix sans vérifier la convention applicable.";
export const isValidIdcc = (raw: string | null | undefined) => /^\d{4}$/.test((raw ?? "").trim());
export const idccLabel = (code: string | null | undefined) => {
  if (!code) return null;
  const o = IDCC_OPTIONS.find((x) => x.code === code);
  return o ? `${o.label} (IDCC ${o.code})` : `IDCC ${code}`;
};

/**
 * Lit le choix du formulaire : « 1979 », « 1501 », ou « autre » + numéro libre à 4 chiffres.
 * Renvoie { idcc } ou { error }.
 */
export function parseIdccChoice(
  choice: string | null | undefined,
  other: string | null | undefined,
): { idcc: string | null } | { error: string } {
  const c = (choice ?? "").trim();
  if (!c) return { idcc: null };
  if (c === "autre") {
    const o = (other ?? "").replace(/\s/g, "");
    if (!o) return { error: "Convention collective : indiquez le numéro IDCC (4 chiffres)." };
    return isValidIdcc(o)
      ? { idcc: o }
      : { error: "Convention collective : le numéro IDCC compte 4 chiffres (ex. 1979)." };
  }
  return isValidIdcc(c) ? { idcc: c } : { error: "Convention collective inconnue." };
}

/** Champs Zod partagés (fiche établissement, mentions employeur). Vide = null. */
export const siretField = z
  .string()
  .optional()
  .nullable()
  .transform((v) => compactDigits(v))
  .superRefine((v, c) => {
    const e = siretError(v);
    if (e) c.addIssue({ code: "custom", message: e });
  });
export const apeField = z
  .string()
  .optional()
  .nullable()
  .transform((v, c) => {
    if (!v || !v.trim()) return null;
    const n = normalizeApe(v);
    if (!n) {
      c.addIssue({ code: "custom", message: "Code APE : format NN.NNL attendu (ex. 56.10A)." });
      return z.NEVER;
    }
    return n;
  });

/**
 * Ce qui manque à la fiche d'identité d'un établissement (liste vide = fiche complète). Règle unique de la liste
 * « Pour bien démarrer » et de la page de l'établissement : SIRET présent ET clé de contrôle valide, code APE,
 * convention collective, adresse et code postal.
 */
export function establishmentIdentityMissing(e: {
  siret: string | null;
  apeCode: string | null;
  idcc: string | null;
  addressLine: string | null;
  postalCode: string | null;
}): string[] {
  return [
    !e.siret ? "SIRET" : !isValidSiret(e.siret) && "SIRET valide",
    !e.apeCode && "code APE",
    !e.idcc && "convention collective",
    !(e.addressLine && e.postalCode) && "adresse",
  ].filter((x): x is string => !!x);
}

/** Numéro de TVA intracommunautaire français calculé depuis le SIREN (clé = (12 + 3 × (SIREN mod 97)) mod 97). null si SIREN invalide. */
export function frenchVatFromSiren(raw: string | null | undefined): string | null {
  const siren = compactDigits(raw);
  if (!siren || !isValidSiren(siren)) return null;
  const key = (12 + 3 * (Number(siren) % 97)) % 97;
  return `FR${String(key).padStart(2, "0")}${siren}`;
}
