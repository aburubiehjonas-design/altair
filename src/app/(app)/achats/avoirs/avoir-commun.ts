/** Demande d'avoir : ligne à réclamer, différence de prix et montant (voir `credit-forms.tsx`). */
import { typedNumber } from "@/lib/format/nombre-saisi";
import type { CreditState } from "./actions";
import { D } from "@/lib/finance/decimal";
import { Money } from "@/lib/finance/money";

export const idle: CreditState = { status: "idle", message: null };
export const norm = (v: string) => typedNumber(v);
export const fr = (v: string) => v.replace(".", ",");
export const cell = "h-10 text-meta xl:h-9";
export const GRID = "xl:grid-cols-[minmax(0,2fr)_10rem_9.5rem_5rem_7rem_6.5rem_2.25rem]";

export type CreditLineInit = {
  itemId: string | null;
  label: string;
  unit: string;
  category: string;
  reason: string;
  quantity: string;
  unitPriceHt: string;
  note: string;
  /** Erreur de prix (v0.250) : prix mercuriale et prix du BL ; le prix réclamé est leur différence. */
  expectedUnitPriceHt?: string | null;
  deliveredUnitPriceHt?: string | null;
};
export type Line = CreditLineInit & { key: number };
export type Item = { id: string; name: string; unit: string; category: string };

let seq = 1;
/** Clé d'une ligne à l'écran, jamais envoyée. */
export const nouvelleCle = () => seq++;
export const withKey = (l: CreditLineInit): Line => ({
  ...l,
  key: nouvelleCle(),
  quantity: fr(l.quantity),
  unitPriceHt: fr(l.unitPriceHt),
  expectedUnitPriceHt: l.expectedUnitPriceHt ? fr(l.expectedUnitPriceHt) : "",
  deliveredUnitPriceHt: l.deliveredUnitPriceHt ? fr(l.deliveredUnitPriceHt) : "",
});
export const isNum = (v: string) => /^\d+(\.\d+)?$/.test(v);
/** Différence prix du BL − prix mercuriale (erreur de prix), ou null tant qu'un des deux manque. */
export function priceGap(l: Line): D | null {
  if (l.reason !== "erreur_prix") return null;
  const e = norm(l.expectedUnitPriceHt ?? ""),
    d = norm(l.deliveredUnitPriceHt ?? "");
  return isNum(e) && isNum(d) ? new D(d).minus(e) : null;
}
export const unitPrice = (l: Line) => {
  const g = priceGap(l);
  return g ? g.toFixed() : norm(l.unitPriceHt);
};

export function amount(l: Line): Money | null {
  const q = norm(l.quantity),
    p = unitPrice(l);
  if (!/^\d+(\.\d+)?$/.test(q) || !/^\d+(\.\d+)?$/.test(p)) return null;
  return Money.of(new D(q).times(p)).round();
}

/** Première chose à compléter avant l'envoi, dans l'ordre de l'écran ; null si la demande est prête (C03-349). */
export function creditMissing(supplierId: string, lines: Line[]): string | null {
  if (!supplierId) return "Pour créer la demande, choisissez le fournisseur.";
  if (!lines.length) return "Ajoutez au moins un produit.";
  for (const [i, l] of lines.entries()) {
    const n = i + 1;
    if (!l.label.trim()) return `Pour créer la demande, indiquez le produit de la ligne ${n}.`;
    if (!isNum(norm(l.quantity))) return `Pour créer la demande, corrigez la quantité de la ligne ${n} (ex. 1,5).`;
    if (l.reason === "erreur_prix") {
      const gap = priceGap(l);
      if (!gap) return `Pour créer la demande, indiquez le prix mercuriale et le prix du BL de la ligne ${n}.`;
      if (gap.lte(0)) return `Ligne ${n} : le prix du BL doit dépasser le prix mercuriale.`;
    }
    if (!amount(l)) return `Pour créer la demande, indiquez le prix HT de la ligne ${n} (ex. 9,10).`;
  }
  return Money.sum(lines.map((l) => amount(l)!)).isZero()
    ? "Le total demandé est de 0 € : vérifiez les quantités et les prix."
    : null;
}

export const REMOVABLE = ["abime", "non_conforme", "dlc_courte", "autre"];
