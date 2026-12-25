/**
 * Identifiants d'un établissement : SIRET, code APE (NAF rév. 2, puis NAF 2025 : voir `naf.ts`) et convention collective (IDCC).
 * Contrôles de forme uniquement : ALTAIR ne consulte pas le répertoire Sirene (aucun appel externe).
 * Un SIRET bien formé n'est donc pas la preuve que l'établissement existe ou est actif.
 */
import { z } from "zod";
import { apeExample } from "./naf";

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
 * Conventions collectives proposées. Le choix reste celui du restaurateur :
 * ALTAIR ne détermine pas la convention applicable (à confirmer avec l'expert-comptable).
 */
export const IDCC_OPTIONS = [
  { code: "1979", label: "Hôtels, cafés, restaurants (HCR)" },
  { code: "1501", label: "Restauration rapide" },
] as const;
export const IDCC_DISCLAIMER =
  "À confirmer avec votre expert-comptable : ALTAIR enregistre votre choix sans vérifier la convention applicable.";
/** Convention des modèles de contrat, des minima et des contrôles du planning d'ALTAIR. */
export const IDCC_HCR = "1979";
/**
 * Convention choisie autre que HCR (audit 360° C07-107) : ALTAIR l'enregistrait, puis écrivait « convention HCR » dans les
 * contrats sans prévenir. Non renseignée : rien à signaler ici, la fiche la réclame déjà.
 */
export const horsHcr = (idcc: string | null | undefined): boolean => isValidIdcc(idcc) && idcc!.trim() !== IDCC_HCR;
export const AVIS_HORS_HCR =
  "ALTAIR suit la convention HCR (IDCC 1979) : modèles de contrat, salaires minimums et contrôles du planning. Pour votre convention, déposez vos trames de contrat et faites valider les règles par votre expert-comptable.";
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
      c.addIssue({ code: "custom", message: `Code APE : format NN.NNL attendu (ex. ${apeExample()}).` });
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

/**
 * Numéro de TVA français mal recopié (audit 360° C07-108) : la clé et le SIREN qu'il contient sont contrôlés. Il s'imprime
 * sur les bons de commande. null = rien à redire (vide, numéro d'un autre pays, ancienne clé avec une lettre).
 */
export function vatError(raw: string | null | undefined): string | null {
  const v = (raw ?? "").replace(/\s/g, "").toUpperCase();
  if (!v.startsWith("FR")) return null;
  if (!/^FR[0-9A-Z]{2}\d{9}$/.test(v))
    return "Numéro de TVA invalide : FR, deux caractères, puis les 9 chiffres du SIREN.";
  const wrong = /^FR\d{11}$/.test(v) ? frenchVatFromSiren(v.slice(4)) !== v : !isValidSiren(v.slice(4));
  return wrong ? "Numéro de TVA invalide : la clé de contrôle ne correspond pas (vérifiez une faute de frappe)." : null;
}

/** Le numéro de TVA porte un autre SIREN que la société. Possible (groupe de TVA) : à signaler, jamais à refuser. */
export const vatHorsSiren = (vat: string | null | undefined, siren: string | null | undefined): boolean =>
  !!siren && /^FR[0-9A-Z]{2}\d{9}$/.test(vat ?? "") && vat!.slice(4) !== siren;

/** Le SIRET d'un restaurant commence par le SIREN de sa société. Un écart (location-gérance) se signale sans être refusé. */
export const siretHorsSiren = (siret: string | null | undefined, siren: string | null | undefined): boolean =>
  !!siret && !!siren && !siret.startsWith(siren);
