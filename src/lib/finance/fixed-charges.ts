/**
 * Charges fixes (v0.568) : saisie la plus simple possible du bail, des charges locatives, de l'électricité, du gaz, de l'eau…
 * Chaque type choisi devient une charge récurrente d'un poste ALTAIR existant (loyer, énergie…) avec son taux de TVA
 * habituel. Une facture Pennylane rangée dans le même poste remplace la saisie sur sa période (moteur du résultat, FIN-PENNY-002) :
 * la saisie n'est qu'un secours. Fonctions pures.
 */
import type { ExpenseCategory } from "./operating-result";
import type { Recurrence } from "./recurrence";

export interface FixedChargeKind {
  code: string;
  label: string;
  category: ExpenseCategory;
  /** Taux de TVA habituel (seul le HT entre dans le résultat). */
  vatRate: string;
}

export const FIXED_CHARGE_KINDS: readonly FixedChargeKind[] = [
  { code: "bail", label: "Loyer (bail)", category: "rent", vatRate: "0.20" },
  { code: "charges_locatives", label: "Charges locatives", category: "rent", vatRate: "0.20" },
  { code: "electricite", label: "Électricité", category: "energy", vatRate: "0.20" },
  { code: "gaz", label: "Gaz", category: "energy", vatRate: "0.20" },
  { code: "eau", label: "Eau", category: "energy", vatRate: "0.055" },
  { code: "assurance", label: "Assurance", category: "insurance", vatRate: "0" },
  { code: "telephone_internet", label: "Téléphone et internet", category: "telecom_software", vatRate: "0.20" },
  { code: "logiciels", label: "Logiciels et abonnements", category: "telecom_software", vatRate: "0.20" },
  { code: "comptable", label: "Expert-comptable", category: "fees", vatRate: "0.20" },
  { code: "banque", label: "Banque et terminal de paiement", category: "bank_fees", vatRate: "0.20" },
  { code: "entretien", label: "Entretien et nettoyage", category: "cleaning_maintenance", vatRate: "0.20" },
  { code: "impots", label: "Impôts et taxes (CFE…)", category: "taxes", vatRate: "0" },
  { code: "autre", label: "Autre charge fixe", category: "other", vatRate: "0.20" },
];

/** Postes considérés comme charges fixes sur l'écran (ni achats, ni salaires, ni commissions calculées). */
export const FIXED_CATEGORIES: readonly ExpenseCategory[] = [
  "rent",
  "energy",
  "insurance",
  "telecom_software",
  "fees",
  "bank_fees",
  "cleaning_maintenance",
  "taxes",
  "other",
];
export const isFixedCategory = (c: string): c is ExpenseCategory => (FIXED_CATEGORIES as readonly string[]).includes(c);

export const FIXED_FREQUENCIES: readonly { code: Exclude<Recurrence, "none">; label: string }[] = [
  { code: "monthly", label: "Chaque mois" },
  { code: "quarterly", label: "Chaque trimestre" },
  { code: "yearly", label: "Chaque année" },
];

export const fixedChargeKind = (code: string) => FIXED_CHARGE_KINDS.find((k) => k.code === code) ?? null;

/** Mois « AAAA-MM » valide ou null. */
export function parseMonth(v: string | undefined | null): string | null {
  if (!v || !/^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/.test(v)) return null;
  const y = Number(v.slice(0, 4));
  return y >= 2000 && y <= 2100 ? v : null;
}

/** Premier et dernier jour d'un mois « AAAA-MM ». */
export function monthPeriod(month: string): { from: string; to: string } {
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7));
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, "0")}` };
}

/** Mois voisin (delta en mois). */
export function shiftMonth(month: string, delta: number): string {
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7)) - 1 + delta;
  const ny = y + Math.floor(m / 12);
  const nm = ((m % 12) + 12) % 12;
  return `${ny}-${String(nm + 1).padStart(2, "0")}`;
}

const MONTHS = [
  "janvier",
  "février",
  "mars",
  "avril",
  "mai",
  "juin",
  "juillet",
  "août",
  "septembre",
  "octobre",
  "novembre",
  "décembre",
];
export const monthLabel = (month: string) => `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
