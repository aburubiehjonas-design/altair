/** Comparatif fournisseurs : petits textes communs aux deux vues (voir `page.tsx`). */
import { D, formatUnitPrice } from "@/lib/finance";

export const PAGE = 50;
export const DAYS = ["L", "M", "M", "J", "V", "S", "D"];
export const missing = <span className="text-xs text-muted">Donnée manquante</span>;
export const pct = (v: D) => `${v.gt(0) ? "+" : ""}${v.toString().replace(".", ",").replace(/^-/, "−")} %`;
/** Prix ramené au kg, au L ou à la pièce : 2 décimales, 3 sous 1 € (0,225 € la pièce). */
export const unitPrice = (v: D) => formatUnitPrice(v.toDecimalPlaces(v.lt(1) ? 3 : 2, D.ROUND_HALF_UP));
export const day = (iso: string) => iso.split("-").reverse().join("/");
export const ago = (iso: string, today: string) => {
  const n = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${iso}T00:00:00Z`)) / 86_400_000);
  return n <= 0 ? "aujourd'hui" : n === 1 ? "hier" : `il y a ${n} j`;
};
