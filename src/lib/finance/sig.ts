import { D, toDecimal } from "./decimal";
import type { Figure, Period } from "./data-status";

/**
 * Soldes intermédiaires de gestion (Finance lot 4, v0.455) calculés depuis la balance comptable Pennylane
 * (GET /trial_balance : numéro de compte, libellé, débits, crédits). Plan comptable général : un produit (classe 7)
 * vaut crédits − débits, une charge (classe 6) débits − crédits. Ce sont les chiffres du comptable à date, pas une
 * estimation ALTAIR ; ils ne remplacent ni le bilan ni la liasse établis par l'expert-comptable (écritures
 * d'inventaire, amortissements et provisions souvent passés seulement à la clôture).
 */

export interface TrialBalanceLine {
  number: string;
  label: string;
  debits: string;
  credits: string;
}

/** Lecture tolérante d'une ligne de balance (noms de champs de la documentation lue le 14/12/2026). */
export function parseTrialBalanceLine(o: Record<string, unknown>): TrialBalanceLine | null {
  const num =
    typeof o.number === "string"
      ? o.number
      : typeof o.formatted_number === "string"
        ? o.formatted_number
        : typeof o.number === "number"
          ? String(o.number)
          : null;
  if (!num || !/^\d/.test(num.trim())) return null;
  // FIN-20 : un montant absent vaut 0 (aucun mouvement) ; un montant présent mais illisible n'est jamais lu comme 0 :
  // la lecture de la balance s'arrête alors avec le numéro du compte (C19-260).
  const amt = (v: unknown): string | null =>
    v === undefined || v === null
      ? "0"
      : typeof v === "number" && Number.isFinite(v)
        ? String(v)
        : typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v.trim())
          ? v.trim()
          : null;
  const debits = amt(o.debits),
    credits = amt(o.credits);
  if (debits === null || credits === null) return null;
  return {
    number: num.trim(),
    label: typeof o.label === "string" ? o.label : "",
    debits,
    credits,
  };
}

/** Comptes pris par un poste : préfixes inclus, préfixes exclus (plus précis). */
type Rule = { in: string[]; out?: string[] };
const match = (n: string, r: Rule) => r.in.some((p) => n.startsWith(p)) && !(r.out ?? []).some((p) => n.startsWith(p));

export const SIG_POSTS = {
  ventesMarchandises: { in: ["707", "7097"] },
  achatsMarchandises: { in: ["607", "6097", "6037"] },
  production: { in: ["70", "71", "72", "73"], out: ["707", "7097"] },
  // C19-010 : tout le reste des comptes 60, sinon un compte général (600000, 603000, 609000) sortait du résultat sans bruit.
  consommations: { in: ["60", "61", "62"], out: ["607", "6097", "6037"] },
  subventions: { in: ["74"] },
  impotsTaxes: { in: ["63"] },
  personnel: { in: ["64"] },
  autresProduitsExpl: { in: ["75", "78", "79"], out: ["786", "787", "796", "797"] },
  autresChargesExpl: { in: ["65", "68"], out: ["686", "687"] },
  produitsFinanciers: { in: ["76", "786", "796"] },
  chargesFinancieres: { in: ["66", "686"] },
  produitsExceptionnels: { in: ["77", "787", "797"] },
  chargesExceptionnelles: { in: ["67", "687"] },
  participationImpot: { in: ["69"] },
  /** Matières et marchandises consommées (repère restaurant : nourriture et boissons). */
  matieres: { in: ["600", "601", "602", "603", "607", "6091", "6092", "6097"] },
} satisfies Record<string, Rule>;

export interface Sig {
  /** Chiffre d'affaires = ventes de marchandises + production vendue (comptes 70). */
  chiffreAffaires: string;
  margeCommerciale: string;
  production: string;
  consommations: string;
  valeurAjoutee: string;
  ebe: string;
  resultatExploitation: string;
  resultatFinancier: string;
  rcai: string;
  resultatExceptionnel: string;
  impot: string;
  resultatNet: string;
  /** Matières consommées (nourriture, boissons), et charges de personnel. */
  matieres: string;
  personnel: string;
  accounts: number;
}

/** Débits − crédits de toute la balance : 0 quand elle est entière. Sinon il manque un compte, ou une partie d'un compte. */
export function balanceGap(lines: readonly TrialBalanceLine[]): string {
  return lines
    .reduce((a, l) => a.plus(toDecimal(l.debits)).minus(toDecimal(l.credits)), new D(0))
    .toDecimalPlaces(2, D.ROUND_HALF_UP)
    .abs()
    .toFixed(2);
}

export function computeSig(lines: readonly TrialBalanceLine[]): Sig {
  const sum = (r: Rule, kind: "produit" | "charge") =>
    lines
      .filter((l) => match(l.number, r))
      .reduce(
        (a, l) =>
          a.plus(
            kind === "produit"
              ? toDecimal(l.credits).minus(toDecimal(l.debits))
              : toDecimal(l.debits).minus(toDecimal(l.credits)),
          ),
        new D(0),
      );
  const P = SIG_POSTS;
  const ventes = sum(P.ventesMarchandises, "produit"),
    achats = sum(P.achatsMarchandises, "charge");
  const marge = ventes.minus(achats);
  const production = sum(P.production, "produit");
  const ca = sum({ in: ["70"] }, "produit");
  const conso = sum(P.consommations, "charge");
  const va = marge.plus(production).minus(conso);
  const personnel = sum(P.personnel, "charge");
  const ebe = va.plus(sum(P.subventions, "produit")).minus(sum(P.impotsTaxes, "charge")).minus(personnel);
  const re = ebe.plus(sum(P.autresProduitsExpl, "produit")).minus(sum(P.autresChargesExpl, "charge"));
  const rf = sum(P.produitsFinanciers, "produit").minus(sum(P.chargesFinancieres, "charge"));
  const rcai = re.plus(rf);
  const rex = sum(P.produitsExceptionnels, "produit").minus(sum(P.chargesExceptionnelles, "charge"));
  const impot = sum(P.participationImpot, "charge");
  const f = (d: D) => d.toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2);
  return {
    chiffreAffaires: f(ca),
    margeCommerciale: f(marge),
    production: f(production),
    consommations: f(conso),
    valeurAjoutee: f(va),
    ebe: f(ebe),
    resultatExploitation: f(re),
    resultatFinancier: f(rf),
    rcai: f(rcai),
    resultatExceptionnel: f(rex),
    impot: f(impot),
    resultatNet: f(rcai.plus(rex).minus(impot)),
    matieres: f(sum(P.matieres, "charge")),
    personnel: f(personnel),
    accounts: lines.length,
  };
}

/**
 * Comptes de personnel d'une balance (audit « chiffres complets », 20/12/2026) : rémunérations brutes (641, 644), charges
 * sociales (645 à 648) et tout le personnel (64). Charges : débits − crédits, au centime.
 */
export function payrollAccounts(lines: readonly TrialBalanceLine[]): { wages: string; social: string; total: string } {
  const sum = (r: Rule) =>
    lines
      .filter((l) => match(l.number, r))
      .reduce((a, l) => a.plus(toDecimal(l.debits).minus(toDecimal(l.credits))), new D(0))
      .toDecimalPlaces(2, D.ROUND_HALF_UP)
      .toFixed(2);
  return {
    wages: sum({ in: ["641", "644"] }),
    social: sum({ in: ["645", "646", "647", "648"] }),
    total: sum(SIG_POSTS.personnel),
  };
}

/** Les SIG affichés, dans l'ordre du plan comptable, avec leur explication courte. */
export const SIG_ROWS: { key: keyof Sig; label: string; hint: string; total?: boolean }[] = [
  {
    key: "chiffreAffaires",
    label: "Chiffre d'affaires",
    hint: "Comptes 70 : ventes de marchandises et production vendue.",
  },
  {
    key: "margeCommerciale",
    label: "Marge commerciale",
    hint: "Ventes de marchandises (707) − achats de marchandises consommés (607 et variation de stock).",
  },
  {
    key: "valeurAjoutee",
    label: "Valeur ajoutée",
    hint: "Marge commerciale + production − consommations des tiers (matières, loyer, énergie, honoraires… comptes 60 hors 607, 61, 62).",
  },
  {
    key: "ebe",
    label: "Excédent brut d'exploitation (EBE)",
    hint: "Valeur ajoutée + subventions (74) − impôts et taxes (63) − personnel (64).",
    total: true,
  },
  {
    key: "resultatExploitation",
    label: "Résultat d'exploitation",
    hint: "EBE + autres produits et reprises (75, 781, 791) − autres charges et dotations (65, 681).",
  },
  {
    key: "resultatFinancier",
    label: "Résultat financier",
    hint: "Produits financiers (76, 786, 796) − charges financières (66, 686), dont les intérêts d'emprunt.",
  },
  {
    key: "rcai",
    label: "Résultat courant avant impôt",
    hint: "Résultat d'exploitation + résultat financier.",
    total: true,
  },
  {
    key: "resultatExceptionnel",
    label: "Résultat exceptionnel",
    hint: "Produits (77, 787, 797) − charges exceptionnelles (67, 687).",
  },
  { key: "impot", label: "Participation et impôt sur les sociétés", hint: "Comptes 69." },
  {
    key: "resultatNet",
    label: "Résultat net",
    hint: "Résultat courant + exceptionnel − participation et impôt.",
    total: true,
  },
];

const SIG_SOURCE = "Balance comptable Pennylane (GET /trial_balance, lecture seule)";

/** Un solde du comptable, avec sa source et sa formule : « Donnée manquante » sans écriture sur la période. */
export function sigFigure(sig: Sig | null, key: keyof Sig, label: string, period: Period): Figure {
  const v = sig ? String(sig[key]) : null;
  return {
    key: `sig_${key}`,
    label,
    value: v,
    unit: "EUR",
    status: v === null ? "missing" : "real_unvalidated",
    reliability: v === null ? "none" : "high",
    formula: SIG_ROWS.find((r) => r.key === key)?.hint ?? "",
    sources: [SIG_SOURCE],
    period,
    lastSyncAt: null,
    computedAt: new Date().toISOString(),
    validation: "not_validated",
    evidence: [],
    isDemo: false,
    warnings:
      v === null
        ? ["Aucune écriture dans Pennylane sur la période."]
        : [
            "Chiffres du comptable à date : écritures de fin de mois ou d'exercice (stock, amortissements, paie) parfois passées plus tard.",
          ],
  };
}
