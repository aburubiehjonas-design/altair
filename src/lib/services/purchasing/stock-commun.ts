import { pasTropGrand, tropGrand } from "@/lib/format/nombre-trop-grand";
import { typedNumber } from "@/lib/format/nombre-saisi";
import { z } from "zod";
import { type DB } from "@/lib/db/pool";
import { DomainError } from "@/lib/errors";
import { isCalendarDay } from "@/lib/format/date-heure";

export class StockError extends DomainError {}
export const parisToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
export const frDate = (iso: string) => iso.split("-").reverse().join("/");
export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
export const isUuid = (v: string) => z.string().uuid().safeParse(v).success;
export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date incomplète : choisissez le jour, le mois et l'année.")
  .refine(isCalendarDay, "Date incomplète : choisissez le jour, le mois et l'année.");
export const qtyStr = z
  .string()
  .trim()
  .transform((v) => typedNumber(v, ""))
  .refine(pasTropGrand, tropGrand("Quantité"))
  .refine((v) => /^\d{1,13}(\.\d{1,4})?$/.test(v), "Quantité invalide (ex. 2,5)");
