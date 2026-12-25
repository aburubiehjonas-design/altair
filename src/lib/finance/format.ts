import { D, toDecimal, type DecimalInput } from "./decimal";

const group = (s: string) => s.replace(/\B(?=(\d{3})+(?!\d))/g, " ");

/** Taux de TVA (fraction) en pourcentage français : 0.055 → « 5,5 % ». */
export function formatVatRate(rate: DecimalInput): string {
  return `${toDecimal(rate, "taux").times(100).toDecimalPlaces(2, D.ROUND_HALF_UP).toString().replace(".", ",")} %`;
}

/** Prix unitaire : au moins 2 décimales, jusqu'à 6 sans zéros inutiles (2,4567 €). */
export function formatUnitPrice(value: DecimalInput): string {
  const d = toDecimal(value, "prix").toDecimalPlaces(6, D.ROUND_HALF_UP);
  const neg = d.isNegative() && !d.isZero();
  const [i, f = ""] = d.abs().toFixed(6).split(".");
  const frac = f.replace(/0+$/, "").padEnd(2, "0");
  return `${neg ? "−" : ""}${group(i ?? "0")},${frac} €`;
}

/** Quantité sans zéros inutiles : 2.5000 → « 2,5 ». */
export function formatQuantity(value: DecimalInput): string {
  return toDecimal(value, "quantité").toDecimalPlaces(4, D.ROUND_HALF_UP).toString().replace(".", ",");
}

/** Même quantité pour la lecture seulement (jamais dans une case à remplir) : milliers séparés, vrai signe moins. */
export function readableQuantity(value: DecimalInput): string {
  const [i, f] = formatQuantity(value).split(",");
  return `${i!.startsWith("-") ? "−" : ""}${group(i!.replace("-", ""))}${f ? `,${f}` : ""}`;
}
