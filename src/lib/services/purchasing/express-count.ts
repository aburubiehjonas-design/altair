/**
 * Inventaire express de la semaine (lot 3 de l'audit Achats, A-21).
 *
 * Feuille : les 20 produits qui pèsent le plus dans l'établissement (pur : src/lib/purchasing/express-count.ts), avec le stock
 * attendu. Enregistrement : les quantités comptées et les écarts sont figés dans `express_counts`. Ce n'est pas un inventaire
 * validé : rien ne change dans le stock, la valorisation ou le coût matière.
 * Compté le dimanche après minuit, il reste celui de la semaine qui finit (C11-173).
 */
import { pasTropGrand, tropGrand } from "@/lib/format/nombre-trop-grand";
import { typedNumber } from "@/lib/format/nombre-saisi";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { stockLevels, type StockRow } from "@/lib/services/purchasing/stocks-niveaux";
import {
  expressGapTotal,
  expressLine,
  pickExpressItems,
  weekStart,
  type ExpressCandidate,
} from "@/lib/purchasing/express-count";
import { serviceDay } from "@/lib/team/clock";
import { DomainError } from "@/lib/errors";

export class ExpressCountError extends DomainError {}

const qty = z
  .string()
  .trim()
  .transform((v) => typedNumber(v, ""))
  .refine(pasTropGrand, tropGrand("Quantité"))
  .refine((v) => /^\d{1,9}(\.\d{1,4})?$/.test(v), "Quantité invalide (ex. 2,5).");

export function candidateOf(r: StockRow): ExpressCandidate {
  const cost = r.unitCost ?? (r.price ? r.price.price : null);
  return {
    itemId: r.item.id,
    name: r.item.name,
    unit: r.item.unit,
    expected: r.levelQuantity === null ? null : r.levelQuantity.toFixed(),
    unitCost: cost === null ? null : cost.toString(),
    purchased: r.purchased.toFixed(),
  };
}

/** Feuille de la semaine : produits à compter, et le dernier inventaire express de la semaine s'il existe déjà. */
export async function expressCountSheet(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
  now: Date = new Date(),
) {
  assertPermission(ctx, "stock.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const rows = await stockLevels(ctx, establishmentId, {}, dbx);
  const items = pickExpressItems(rows.map(candidateOf));
  const today = serviceDay(now);
  const history = await listExpressCounts(ctx, establishmentId, dbx);
  const thisWeek = history.find((h) => h.countDate >= weekStart(today)) ?? null;
  return { items, today, thisWeek, history };
}

export async function listExpressCounts(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb, limit = 8) {
  assertPermission(ctx, "stock.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const E = schema.expressCounts;
  return dbx
    .select()
    .from(E)
    .where(and(eq(E.organizationId, ctx.organizationId), eq(E.establishmentId, establishmentId)))
    .orderBy(desc(E.countDate), desc(E.createdAt))
    .limit(limit);
}

/** Un inventaire express a-t-il été fait cette semaine (lundi → aujourd'hui) ? */
export async function expressDoneThisWeek(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
  now: Date = new Date(),
): Promise<boolean> {
  const [last] = await listExpressCounts(ctx, establishmentId, dbx, 1);
  return !!last && last.countDate >= weekStart(serviceDay(now));
}

/**
 * Enregistre un inventaire express ; une case vide = non compté. La feuille est refaite à chaque visite : une réception saisie par
 * un collègue pendant le comptage peut en sortir un produit, qui reste accepté (appli Commande, tour 54).
 * Au moins un produit compté.
 */
export async function saveExpressCount(
  ctx: AccessContext,
  establishmentId: string,
  counts: { itemId: string; quantity: string; unit?: string }[],
  dbx: DB = defaultDb,
  now: Date = new Date(),
) {
  assertPermission(ctx, "stock.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const rows = await stockLevels(ctx, establishmentId, { includeArchived: true }, dbx);
  const byId = new Map(rows.map((r) => [r.item.id, r]));
  const filled = counts.filter((c) => c.quantity.trim() !== "");
  if (!filled.length) throw new ExpressCountError("Comptez au moins un produit.");
  const seen = new Set<string>();
  const lines = filled.map((c) => {
    const known = byId.get(c.itemId);
    if (!known || seen.has(c.itemId)) throw new ExpressCountError("Produit inconnu dans cet inventaire express.");
    seen.add(c.itemId);
    const item = candidateOf(known);
    if (c.unit && c.unit !== item.unit)
      throw new ExpressCountError(
        `« ${item.name} » se compte maintenant en ${item.unit}, plus en ${c.unit} : rechargez la page et recomptez ce produit.`,
      );
    const q = qty.safeParse(c.quantity);
    if (!q.success) throw new ExpressCountError(`${item.name} : quantité invalide (ex. 2,5).`);
    return expressLine(item, q.data);
  });
  const gapValue = expressGapTotal(lines);
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .insert(schema.expressCounts)
      .values({
        organizationId: ctx.organizationId,
        establishmentId,
        countDate: serviceDay(now),
        lines,
        gapValue,
        createdBy: ctx.userId,
      })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "express_count.create",
      entityType: "express_count",
      entityId: row!.id,
      after: { establishmentId, lines: lines.length, gapValue },
    });
    return row!;
  });
}
