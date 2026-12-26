/** Détail des congés : types, dates et libellés communs (voir `page.tsx`). */
import { leaveDetail } from "@/lib/services/team/leave";

export const fr = (d: string) => d.split("-").reverse().join("/");
export const MONTHS = [
  "janv.",
  "févr.",
  "mars",
  "avr.",
  "mai",
  "juin",
  "juil.",
  "août",
  "sept.",
  "oct.",
  "nov.",
  "déc.",
];
export const monthLabel = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
export const partLabel = (p: string) => (p === "matin" ? " (matin)" : p === "apres_midi" ? " (après-midi)" : "");

export type Detail = Awaited<ReturnType<typeof leaveDetail>>;
export type Compteurs = Detail["row"]["cp"];
