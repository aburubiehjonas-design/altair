import { type BudgetLine } from "@/lib/services/finance/budget";
import { Money, formatEUR } from "@/lib/finance";

export const MONTHS = [
  "Janvier",
  "Février",
  "Mars",
  "Avril",
  "Mai",
  "Juin",
  "Juillet",
  "Août",
  "Septembre",
  "Octobre",
  "Novembre",
  "Décembre",
];
export const monthLabel = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
export const shift = (m: string, n: number) => {
  const d = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};
export const pctFr = (v: string) => `${v.replace(".", ",")} %`;
export const eur = (v: string) => formatEUR(Money.of(v));
export const fmtTarget = (l: BudgetLine, v: string | null) =>
  v === null ? "—" : l.unit === "EUR" ? eur(v) : l.unit === "percent" ? pctFr(v) : Number(v).toLocaleString("fr-FR");
export const input = (v: string | number | null | undefined) =>
  v === null || v === undefined
    ? ""
    : String(v)
        .replace(/\.0+$/, "")
        .replace(/(\.\d*?)0+$/, "$1")
        .replace(".", ",");

const DAYS = ["dim.", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam."];
export const frDate = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
export const frDay = (iso: string) => `${DAYS[new Date(`${iso}T00:00:00Z`).getUTCDay()]} ${frDate(iso)}`;
export const signed = (v: string) => `${v.startsWith("-") ? "" : "+"}${v.replace(/\.00$/, "").replace(".", ",")}`;
/** Une ligne du tableau. Une fonction, pas un composant : au téléphone, le tableau en cartes lit les vraies lignes. */
export function histRow({
  k,
  label,
  base,
  target,
}: {
  k: string;
  label: string;
  base: string | null;
  target: string | null;
}) {
  return (
    <tr key={k} data-history-line={k}>
      <td>{label}</td>
      <td className="num text-right text-muted">{base ?? "Donnée manquante"}</td>
      <td className="num text-right font-medium">{target ?? <span className="text-muted">Donnée manquante</span>}</td>
    </tr>
  );
}
