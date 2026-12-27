import { typedNumber } from "@/lib/format/nombre-saisi";
import { type PURCHASE_UNIT_CODES } from "@/lib/db/value-lists";
import { and, eq, inArray, isNotNull, sql, type SQLWrapper } from "drizzle-orm";
import { z } from "zod";
import { type DB, schema } from "@/lib/db/pool";
import { type AccessContext } from "@/lib/auth/permissions";
import { D, Money } from "@/lib/finance";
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
export async function unitsBeforeChangeUnchecked(
  organizationId: string,
  itemIds: readonly string[],
  dbx: Pick<DB, "select">,
) {
  const out = new Map<string, UnitChange>();
  if (!itemIds.length) return out;
  const A = schema.auditLog,
    I = schema.purchaseItems;
  const rows = await dbx
    .select({
      itemId: I.id,
      at: I.unitConvertedAt,
      unit: sql<string | null>`${A.before}->>'unit'`,
      factor: sql<string | null>`${A.after}->>'factor'`,
    })
    .from(A)
    .innerJoin(I, sql`${I.id}::text = ${A.entityId}`)
    .where(
      and(
        eq(A.organizationId, organizationId),
        eq(A.entityType, "purchase_item"),
        inArray(A.entityId, [...itemIds]),
        eq(A.action, "purchase_item.content_unit"),
      ),
    )
    .orderBy(A.createdAt);
  for (const r of rows) if (r.at && r.unit && r.factor) out.set(r.itemId, { unit: r.unit, factor: r.factor, at: r.at });
  return out;
}
export interface UnitChange {
  unit: string;
  factor: string;
  at: Date;
}

/** Unité d'une ligne de commande close, telle qu'elle a été commandée et reçue (CMD-325). */
export function closedLineUnit(
  order: { updatedAt: Date },
  line: { createdAt: Date; packSize: string | null },
  unit: string,
  before: UnitChange | undefined,
): string {
  if (!before || line.createdAt >= before.at) return unit;
  const pack = line.packSize ? new D(line.packSize) : null;
  // Colis de 30 commandé en « fûts » : c'étaient déjà des litres.
  if (pack?.eq(before.factor)) return unit;
  if (order.updatedAt < before.at) return before.unit;
  // Bon modifié depuis (reçu après le changement, écart traité…) : passée en litres, la ligne a un colis d'un nombre entier de fûts.
  return pack?.mod(before.factor).isZero() ? unit : before.unit;
}

/** Unité du produit au moment où une pièce figée a été enregistrée. La requête lit `purchase_items` (CMD-328). */
export const unitWhenSaved = (savedAt: SQLWrapper) =>
  sql<string>`(case when purchase_items.unit_converted_at > ${savedAt} then coalesce((select l.before ->> 'unit' from audit_log l
    where l.organization_id = purchase_items.organization_id and l.entity_type = 'purchase_item'
    and l.entity_id = purchase_items.id::text and l.action = 'purchase_item.content_unit'
    order by l.created_at desc limit 1), purchase_items.unit) else purchase_items.unit end)`;

/** Signe comptable : un avoir diminue les achats. */
export const signed = (kind: string, amount: string) =>
  kind === "credit_note" ? Money.of(amount).negate() : Money.of(amount);
