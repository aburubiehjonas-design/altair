import { D, toDecimal, type DecimalInput, FinancialInputError } from "./decimal";
import { Money } from "./money";

/**
 * Taux de TVA applicables en France métropolitaine (CGI art. 278 et s.).
 * Versionnés par date d'effet. Source à re-vérifier par l'expert-comptable :
 * https://www.impots.gouv.fr — BOFiP TVA-LIQ-TAUX.
 * Statut : RÈGLE À VALIDER (voir docs/regles/FINANCIAL_RULES.md §4).
 */
export const FR_VAT_RATES = [
  {
    code: "normal",
    rate: "0.20",
    label: "Taux normal 20 %",
    effectiveFrom: "2014-01-01",
    usage: "Boissons alcoolisées, ventes à emporter de boissons alcoolisées, prestations hors restauration",
  },
  {
    code: "intermediaire",
    rate: "0.10",
    label: "Taux intermédiaire 10 %",
    effectiveFrom: "2014-01-01",
    usage: "Restauration sur place et à emporter à consommation immédiate, boissons non alcoolisées sur place",
  },
  {
    code: "reduit",
    rate: "0.055",
    label: "Taux réduit 5,5 %",
    effectiveFrom: "2012-01-01",
    usage: "Produits alimentaires à emporter pour consommation différée",
  },
  {
    code: "particulier",
    rate: "0.021",
    label: "Taux particulier 2,1 %",
    effectiveFrom: "1990-01-01",
    usage: "Cas particuliers (presse, médicaments remboursables)",
  },
  {
    code: "zero",
    rate: "0",
    label: "Exonéré / 0 %",
    effectiveFrom: "1990-01-01",
    usage: "Opérations exonérées ou hors champ",
  },
] as const;

export const ALLOWED_VAT_RATES: readonly string[] = FR_VAT_RATES.map((r) => r.rate);

const KNOWN_RATES: readonly D[] = FR_VAT_RATES.map((r) => new D(r.rate));

export function assertKnownVatRate(rate: DecimalInput): D {
  const d = toDecimal(rate, "taux de TVA");
  if (!KNOWN_RATES.some((r) => r.equals(d))) {
    throw new FinancialInputError(`Taux de TVA non reconnu : ${d.toString()}`);
  }
  return d;
}

/**
 * Normalise un taux saisi en pourcentage (« 10 », « 5,5 ») ou en fraction (« 0.1 »).
 * Un taux > 1 est interprété comme un pourcentage.
 */
export function parseVatRate(input: string): D {
  const s = input.trim().replace("%", "").replace(",", ".").trim();
  const d = toDecimal(s, "taux de TVA");
  const rate = d.greaterThan(1) ? d.div(100) : d;
  return assertKnownVatRate(rate);
}

export interface VatBreakdown {
  ht: Money;
  vat: Money;
  ttc: Money;
  rate: D;
}

/**
 * HT → TVA, TTC. La TVA est arrondie au centime ; TTC = HT + TVA (cohérence garantie).
 */
export function fromHT(ht: Money, rate: DecimalInput): VatBreakdown {
  const r = assertKnownVatRate(rate);
  const htR = ht.round();
  const vat = htR.mul(r).round();
  return { ht: htR, vat, ttc: htR.add(vat), rate: r };
}

/**
 * TTC → HT, TVA. Le HT est arrondi au centime ; TVA = TTC − HT (le TTC encaissé
 * fait foi, conformément aux tickets de caisse).
 */
export function fromTTC(ttc: Money, rate: DecimalInput): VatBreakdown {
  const r = assertKnownVatRate(rate);
  const ttcR = ttc.round();
  const ht = ttcR.div(new D(1).plus(r)).round();
  return { ht, vat: ttcR.sub(ht), ttc: ttcR, rate: r };
}

/** Ventilation de TVA par taux (pour contrôle de cohérence avec les clôtures de caisse). */
export function vatByRate(lines: readonly VatBreakdown[]): Map<string, { ht: Money; vat: Money; ttc: Money }> {
  const out = new Map<string, { ht: Money; vat: Money; ttc: Money }>();
  for (const l of lines) {
    const key = l.rate.toString();
    const cur = out.get(key) ?? { ht: Money.zero(), vat: Money.zero(), ttc: Money.zero() };
    out.set(key, { ht: cur.ht.add(l.ht), vat: cur.vat.add(l.vat), ttc: cur.ttc.add(l.ttc) });
  }
  return out;
}
