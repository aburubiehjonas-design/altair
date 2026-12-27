import { typedNumber } from "@/lib/format/nombre-saisi";
import { type PURCHASE_UNIT_CODES } from "@/lib/db/value-lists";
import { and, eq, inArray, isNotNull, sql, type SQLWrapper } from "drizzle-orm";
import { z } from "zod";
import { type DB, schema } from "@/lib/db/pool";
import { type AccessContext } from "@/lib/auth/permissions";
import { Money } from "@/lib/finance";
import { writeAudit } from "@/lib/services/core/audit";
import { DomainError } from "@/lib/errors";
import { isCalendarDay } from "@/lib/format/date-heure";

export type PurchaseUnit = (typeof PURCHASE_UNIT_CODES)[number];

export class PurchaseError extends DomainError {}

export const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => v || null);
export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date incomplète : choisissez le jour, le mois et l'année.")
  .refine(isCalendarDay, "Date incomplète : choisissez le jour, le mois et l'année.");
export const decimal = (label: string, places: number) =>
  z
    .string()
    .trim()
    .transform((v) => typedNumber(v, ""))
    .refine((v) => new RegExp(`^\\d{1,13}(\\.\\d{1,${places}})?$`).test(v), `${label} invalide (ex. 12,50)`);

export const PURCHASE_UNITS = [
  "kg",
  "g",
  "L",
  "cl",
  "pièce",
  "botte",
  "carton",
  "caisse",
  "pack",
  "colis",
  "bouteille",
  "fût",
  "BIB",
  "sachet",
  "lot",
  "heure",
  "forfait",
] as const;

export function uniqueViolation(e: unknown): boolean {
  const s = e instanceof Error ? e.message + String((e as { cause?: unknown }).cause ?? "") : String(e);
  return /duplicate key|unique constraint/i.test(s);
}

/**
 * Produit archivé qui porte ce nom avec cette unité : réactivé et rendu, sinon null (C12-024). Le nom d'un produit archivé
 * reste réservé : un import qui voulait le recréer échouait en entier, ou perdait son prix sans le dire. Droits vérifiés
 * par l'appelant.
 */
export async function restoreArchivedItemUnchecked(
  dbx: DB,
  ctx: AccessContext,
  name: string,
  unit: string,
): Promise<string | null> {
  const I = schema.purchaseItems;
  return await dbx.transaction(async (tx) => {
    const [row] = await tx
      .update(I)
      .set({ archivedAt: null, updatedAt: new Date() })
      .where(
        and(
          eq(I.organizationId, ctx.organizationId),
          isNotNull(I.archivedAt),
          sql`lower(${I.name}) = lower(${name.trim()})`,
          sql`${I.unit} = ${unit}`,
        ),
      )
      .returning({ id: I.id });
    if (!row) return null;
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "product.restore",
      entityType: "purchase_item",
      entityId: row.id,
      after: { source: "import" },
    });
    return row.id;
  });
}

/**
 * Achat noté avant que le produit passe au litre ou au kilo : ses quantités et ses prix sont encore en fûts (C03-077). Le même jour,
 * c'est l'heure d'enregistrement de la pièce qui tranche.
 */
export const beforeUnitChange = (convertedAt: SQLWrapper, day: SQLWrapper, savedAt: SQLWrapper) =>
  sql<boolean>`(${convertedAt} IS NOT NULL AND (${day} < (${convertedAt} at time zone 'Europe/Paris')::date
    OR (${day} = (${convertedAt} at time zone 'Europe/Paris')::date AND ${savedAt} < ${convertedAt})))`;

/** Unité d'avant et contenance (1 fût = 30 L) des produits passés au litre ou au kilo, relues dans le journal. */
export async function unitsBeforeChangeUnchecked(organizationId: string, itemIds: readonly string[], dbx: DB) {
  const out = new Map<string, { unit: string; factor: string }>();
  if (!itemIds.length) return out;
  const A = schema.auditLog;
  const rows = await dbx
    .select({
      itemId: A.entityId,
      unit: sql<string | null>`${A.before}->>'unit'`,
      factor: sql<string | null>`${A.after}->>'factor'`,
    })
    .from(A)
    .where(
      and(
        eq(A.organizationId, organizationId),
        eq(A.entityType, "purchase_item"),
        inArray(A.entityId, [...itemIds]),
        eq(A.action, "purchase_item.content_unit"),
      ),
    )
    .orderBy(A.createdAt);
  for (const r of rows) if (r.itemId && r.unit && r.factor) out.set(r.itemId, { unit: r.unit, factor: r.factor });
  return out;
}

/** Signe comptable : un avoir diminue les achats. */
export const signed = (kind: string, amount: string) =>
  kind === "credit_note" ? Money.of(amount).negate() : Money.of(amount);
