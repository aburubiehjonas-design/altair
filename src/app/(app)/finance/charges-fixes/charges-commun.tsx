/** Charges fixes : types, dates et textes communs (voir `page.tsx`). */
import { fixedChargesOfMonth } from "@/lib/services/finance/fixed-charges";

const DAYS = ["dim.", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam."];
export const dayName = (iso: string) => DAYS[new Date(`${iso}T12:00:00Z`).getUTCDay()]!;
export const fr = (iso: string) => iso.split("-").reverse().join("/");
export const missing = <span className="text-xs text-muted">Donnée manquante</span>;

export type ChargesDuMois = Awaited<ReturnType<typeof fixedChargesOfMonth>>;
