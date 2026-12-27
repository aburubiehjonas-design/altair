/** Ma fiche Google : écriture des mois, notes et dates (voir `page.tsx`). */
import { getGoogleFiche } from "@/lib/services/marketing/google-fiche";

export type Fiche = Awaited<ReturnType<typeof getGoogleFiche>>;

const MONTHS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
const MONTH_LONG = [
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
export const mLabel = (m: string) => MONTHS[Number(m.slice(5, 7)) - 1] ?? m;
export const mLong = (m: string) => `${MONTH_LONG[Number(m.slice(5, 7)) - 1] ?? m} ${m.slice(0, 4)}`;
export const dec = (n: number) => n.toLocaleString("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
export const fmtAt = (iso: string) =>
  new Date(iso).toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" });
export const frDate = (iso: string) => iso.split("-").reverse().join("/");
