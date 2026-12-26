/** Préparation de la paie : types, dates et heures communs (voir `page.tsx`). */
import { payrollMonth } from "@/lib/services/team/payroll";
import { decimalHours } from "@/lib/team/payroll";

export const fr = (d: string) => d.split("-").reverse().join("/");
export const hh = (min: number) => (min ? decimalHours(min) : "—");

export type MoisPaie = Awaited<ReturnType<typeof payrollMonth>>;
