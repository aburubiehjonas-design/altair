import { tropLong } from "@/lib/format/trop-long";
import { z } from "zod";
import { type DB } from "@/lib/db/pool";
import { DomainError } from "@/lib/errors";
import { isCalendarDay } from "@/lib/format/date-heure";

export class ReservationError extends DomainError {}
/** Morceau de téléphone recherché : « 06 12 » → « 612 » (les numéros français sont enregistrés en +33…). */
export function phoneFragment(term: string): string | null {
  if (!/^[\d\s.+()-]+$/.test(term)) return null;
  let d = term.replace(/\D/g, "");
  if (d.startsWith("0033")) d = d.slice(4);
  else if (d.startsWith("33") && d.length > 9) d = d.slice(2);
  else if (d.startsWith("0")) d = d.slice(1);
  return d.length >= 2 ? d : null;
}
export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
export const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
export const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Heure incomplète : écrivez-la comme 14:30.");
export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date incomplète : choisissez le jour, le mois et l'année.")
  .refine(isCalendarDay, "Date incomplète : choisissez le jour, le mois et l'année.");
/** `quoi` : nom du champ, pour dire lequel est trop long et de combien. */
export const optText = (max: number, quoi = "Texte") =>
  z
    .string()
    .trim()
    .max(max, tropLong(quoi, max))
    .optional()
    .nullable()
    .transform((v) => v || null);
export const optInt = (min: number, max: number, msg: string) =>
  z
    .union([z.literal(""), z.null(), z.coerce.number().int().min(min, msg).max(max, msg)])
    .optional()
    .transform((v) => (v === "" || v === undefined || v === null ? null : v));
export const isExclusion = (e: unknown) =>
  ((e as { code?: string }).code ?? (e as { cause?: { code?: string } }).cause?.code) === "23P01";
