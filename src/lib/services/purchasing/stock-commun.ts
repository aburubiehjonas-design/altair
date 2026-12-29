import { pasTropGrand, tropGrand } from "@/lib/format/nombre-trop-grand";
import { typedNumber } from "@/lib/format/nombre-saisi";
import { z } from "zod";
import { and, asc, eq, inArray } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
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

/**
 * Tient ces produits jusqu'à la fin de la transaction et compare leur unité à celle de la saisie : « 4 fûts » enregistrés
 * pendant que le produit passe en litres devenaient 4 L (C12-364). À appeler avant toute autre écriture. Rend le premier produit
 * dont l'unité a changé, sinon null. Droits déjà vérifiés par l'appelant.
 */
export async function uniteChangeeUnchecked(tx: Tx, organizationId: string, saisies: ReadonlyMap<string, string>) {
  if (!saisies.size) return null;
  const I = schema.purchaseItems;
  const tenus = await tx
    .select({ id: I.id, name: I.name, unit: I.unit })
    .from(I)
    .where(and(eq(I.organizationId, organizationId), inArray(I.id, [...saisies.keys()])))
    .orderBy(asc(I.id))
    .for("share");
  return tenus.find((i) => i.unit !== saisies.get(i.id)) ?? null;
}
