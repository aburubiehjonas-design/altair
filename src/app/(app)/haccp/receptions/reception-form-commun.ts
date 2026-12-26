/** Ce que reçoit la réception HACCP, ses catégories et la lecture des températures tapées. */
import { impossibleTemperature } from "@/lib/haccp/offline-queue";
import { Ellipsis, Milk, Package, Snowflake } from "lucide-react";
import { signedTemperature } from "@/components/haccp/temperature-input";

export type Goods = "frais" | "surgele" | "sec" | "autres";
export type Temp = { neg: boolean; digits: string };
export type Extra = {
  key: number;
  label: string;
  category: string;
  t: Temp;
  dlc: string | null;
  lotNumber: string | null;
  packagingOk: boolean;
  labelOk: boolean;
  itemId: string | null;
  /** Correction d'un contrôle : repris tels quels, rien ne se perd (C01-293). */
  quantity?: string | null;
  note?: string | null;
  /** Correction : la date ou l'état du produit étaient notés, ils se corrigent aussi (C01-294). */
  avecDate?: boolean;
  avecEtat?: boolean;
};
export type ReceptionInitial = {
  id: string;
  supplierId: string | null;
  supplierName: string;
  deliveryNote: string;
  goods: Goods[];
  declaredConform: boolean | null;
  problem: string;
  correctiveAction: string;
  decision: string;
  comment: string;
  temps: Partial<Record<"frais" | "surgele" | "autres", string>>;
  extras: {
    label: string;
    category: string;
    temperature: string | null;
    dlc: string | null;
    lotNumber: string | null;
    packagingOk: boolean;
    labelOk: boolean;
    itemId: string | null;
    quantity?: string | null;
    note?: string | null;
  }[];
  /** Jour de la livraison : une date limite se juge ce jour-là. */
  jour?: string;
};
export type Cat = { code: string; label: string; max: string | null };

export const GOODS: { code: Goods; label: string; Icon: typeof Milk }[] = [
  { code: "frais", label: "Frais", Icon: Milk },
  { code: "surgele", label: "Surgelé", Icon: Snowflake },
  { code: "sec", label: "Sec", Icon: Package },
  { code: "autres", label: "Autres", Icon: Ellipsis },
];
export type ChampTemperature = {
  code: "frais" | "surgele" | "autres";
  label: string;
  max: string | null;
  start: number;
  required: boolean;
};
export const TEMP_FIELDS: ChampTemperature[] = [
  { code: "frais", label: "Température produits frais", max: "4", start: 40, required: true },
  { code: "surgele", label: "Température surgelés", max: "-18", start: -180, required: true },
  { code: "autres", label: "Température autres produits", max: null, start: 40, required: false },
];
export const EXTRA_CHIPS = [
  { code: "frais_global", label: "Frais", start: 40 },
  { code: "surgele", label: "Surgelé", start: -180 },
  { code: "poisson", label: "Poisson", start: 20 },
  { code: "viande_hachee", label: "Viande hachée", start: 20 },
];

/** Aide à la saisie uniquement (affichage, boutons + et −) : la conformité officielle est recalculée par le serveur en Decimal. */
export const tenths = (t: Temp): number | null => {
  const s = signedTemperature(t.neg, t.digits);
  return s && !impossibleTemperature(s) ? Math.round(Number(s.replace(",", ".")) * 10) : null;
};
/** « 9999 » ou « 1.2.3 » : ni « Conforme » ni « Trop chaud », une faute de frappe à corriger (tour 20). */
export const illisible = (t: Temp) => !!t.digits && tenths(t) === null;
export const fromTenths = (n: number): Temp => ({
  neg: n < 0,
  digits: (Math.abs(n) / 10).toFixed(Math.abs(n) % 10 ? 1 : 0).replace(".", ","),
});
export const toTemp = (v: string | null | undefined): Temp =>
  v ? { neg: v.startsWith("-"), digits: v.replace(/^-/, "").replace(".", ",") } : { neg: false, digits: "" };
export const fmt = (max: string) => `${max.replace("-", "−")} °C`;

export type Props = {
  establishmentId: string;
  suppliers: { id: string; name: string }[];
  otherSuppliers: string[];
  categories: readonly Cat[];
  canManageSuppliers: boolean;
  initial?: ReceptionInitial | null;
};

export const champ =
  "h-14 w-full rounded-xl border border-border bg-field px-4 text-base text-fg shadow-xs focus:border-accent focus:outline-none";
export const titreChamp = "mb-2 block text-body font-semibold text-fg";
