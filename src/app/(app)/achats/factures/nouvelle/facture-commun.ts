/** Saisie d'une facture : ligne, unités et préremplissage (voir `invoice-form.tsx`). */
import { typedNumber } from "@/lib/format/nombre-saisi";
import { categoryVatRate } from "@/lib/purchasing/invoice-prefill";

export type Supplier = { id: string; name: string; defaultCategory: string; paymentTermsDays: number | null };
export type Item = { name: string; unit: string; category: string; vatRate: string | null };
export type Line = {
  key: number;
  label: string;
  category: string;
  quantity: string;
  unit: string;
  unitPriceHt: string;
  vatRate: string;
  trackPrice: boolean;
};

export const UNITS = [
  "kg",
  "g",
  "L",
  "cl",
  "pièce",
  "botte",
  "carton",
  "colis",
  "bouteille",
  "fût",
  "lot",
  "heure",
  "forfait",
];
export const norm = (v: string) => typedNumber(v);
export const cell = "h-9 text-meta";
/** Téléphone : chaque champ de ligne porte son libellé (l'en-tête du tableau est masqué). */
export const lab =
  "max-xl:p-0 max-xl:before:content-[attr(data-label)] max-xl:before:mb-1 max-xl:before:block max-xl:before:text-xs max-xl:before:font-medium max-xl:before:text-muted";

let seq = 1;
/** Clé d'une ligne à l'écran, jamais envoyée. */
export const nouvelleCle = () => seq++;
export const newLine = (category: string): Line => ({
  key: nouvelleCle(),
  label: "",
  category,
  quantity: "1",
  unit: "kg",
  unitPriceHt: "",
  vatRate: categoryVatRate(category),
  trackPrice: true,
});

export type InvoicePrefill = {
  purchaseOrderId?: string;
  orderNumber?: string;
  creditRequestId?: string;
  requestNumber?: string;
  kind?: "invoice" | "credit_note";
  lines: {
    label: string;
    category: string;
    quantity: string;
    unit: string;
    unitPriceHt: string;
    vatRate: string | null;
  }[];
};
