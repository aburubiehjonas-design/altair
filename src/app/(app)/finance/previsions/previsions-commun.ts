import { Money, formatEUR, formatEcart, nombreSigne, type SimulationLevers, type SimulationLine } from "@/lib/finance";
import { param } from "@/lib/web/params";

export const HORIZONS = [7, 14, 31] as const;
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
export const monthLabel = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
export const fmtDay = (d: string) => d.split("-").reverse().join("/");
export const eur = (v: string | null) => (v === null ? "—" : formatEUR(Money.of(v)));
export const str = param;
export const LEVERS: {
  key: keyof SimulationLevers;
  param: string;
  label: string;
  hint: string;
  placeholder: string;
}[] = [
  { key: "pricePct", param: "p", label: "Prix de vente (%)", hint: "ex. 5 pour +5 %", placeholder: "0" },
  { key: "coversPct", param: "c", label: "Couverts (%)", hint: "ex. -10", placeholder: "0" },
  {
    key: "foodCostPct",
    param: "f",
    label: "Coût nourriture visé (%)",
    hint: "aliments + boissons ÷ CA HT",
    placeholder: "inchangé",
  },
  { key: "payrollPct", param: "s", label: "Masse salariale (%)", hint: "ex. 3", placeholder: "0" },
  {
    key: "fixedDeltaHt",
    param: "x",
    label: "Autres charges (€ HT sur le mois)",
    hint: "ex. -300 de loyer",
    placeholder: "0",
  },
];

export function deltaText(l: SimulationLine): { text: string; tone: string } {
  if (l.delta === null) return { text: "—", tone: "text-muted" };
  const neg = l.delta.startsWith("-");
  const zero = /^-?0(\.0+)?$/.test(l.delta);
  const text =
    l.unit === "EUR"
      ? formatEcart(Money.of(l.delta))
      : l.unit === "percent"
        ? `${nombreSigne(l.delta)} pt`
        : `${neg || zero ? "" : "+"}${Number(l.delta).toLocaleString("fr-FR").replace(/^-/, "−")}`;
  const good = zero ? null : l.lowerIsBetter ? neg : !neg;
  return { text, tone: good === null ? "text-muted" : good ? "text-success" : "text-danger" };
}
