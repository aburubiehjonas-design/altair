/**
 * Budgets d'achat par poste et commandes à valider (v0.401, lot 2 Achats).
 *
 * - Chaque commande porte un poste (cuisine, bar, salle, entretien) ; les anciennes restent « non affectées ».
 * - Chaque établissement peut fixer un budget HT par poste et par semaine (lundi → dimanche, heure de Paris).
 * - Engagé de la semaine = commandes envoyées, confirmées ou reçues dont la date de commande tombe dans la semaine
 *   (montant reçu s'il est connu, sinon total HT du bon, frais de livraison compris).
 * - Une commande qui ferait dépasser le budget, envoyée par quelqu'un sans le droit « purchases.approve » (chef, appli
 *   COMMANDE…), ne part pas : elle devient « à valider ». Un responsable la valide en un clic (elle part alors chez le
 *   fournisseur comme d'habitude) ou la refuse avec un motif (elle redevient un brouillon modifiable).
 * - Pas de budget réglé pour un poste = aucune jauge ni validation pour ce poste (rien ne change par rapport à avant).
 */
import { unpricedLinesSql } from "@/lib/purchasing/unpriced-sql";
import { allFor } from "@/lib/db/concurrency";
import { typedNumber } from "@/lib/format/nombre-saisi";
import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { PermissionDeniedError, assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { Money } from "@/lib/finance";
import {
  COST_CENTERS,
  COST_CENTER_LABELS,
  budgetGauge,
  isCostCenter,
  needsApproval,
  weekBounds,
  type BudgetGauge,
  type CostCenter,
} from "@/lib/purchasing/cost-centers";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";

const todayParis = (now: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(now);
const O = () => schema.purchaseOrders;

/** Peut régler les budgets : qui valide les commandes, ou qui gère le budget de l'organisation (contrôleur de gestion, direction). */
export const canSetBudgets = (ctx: AccessContext) =>
  hasPermission(ctx, "purchases.approve") || hasPermission(ctx, "budget.manage");

/** Budgets réglés pour un établissement (poste → montant HT par semaine). Sans contrôle de droits. */
export async function budgetsForUnchecked(
  organizationId: string,
  establishmentId: string,
  dbx: DB = defaultDb,
): Promise<Map<CostCenter, Money>> {
  const B = schema.purchaseBudgets;
  const rows = await dbx
    .select({ c: B.costCenter, v: B.weeklyHt })
    .from(B)
    .where(and(eq(B.organizationId, organizationId), eq(B.establishmentId, establishmentId)));
  return new Map(rows.filter((r) => isCostCenter(r.c)).map((r) => [r.c as CostCenter, Money.of(r.v)]));
}

/** Engagé de la semaine (et à valider) par poste ; la clé « null » regroupe les commandes non affectées. Sans contrôle de droits. */
export async function weekSpendUnchecked(
  organizationId: string,
  establishmentId: string,
  now = new Date(),
  dbx: DB = defaultDb,
) {
  const { monday, sunday } = weekBounds(todayParis(now));
  const o = O();
  const orderedDay = sql`(${o.orderedAt} at time zone 'Europe/Paris')::date`;
  // Même règle que `orderAmountHt` : les frais de livraison restent comptés une fois la commande reçue (C03-185).
  const amount = sql<string>`coalesce(sum(case when ${o.status} = 'received' then coalesce(${o.receivedHt} + case when ${o.receivedHt} = 0 then 0 else ${o.deliveryFeeHt} end, ${o.totalHt}) else ${o.totalHt} end), 0)::text`;
  // Prix inconnu : la ligne vaut 0 € dans le total. La jauge le dit, un budget presque vide passait sinon pour respecté (C03-305).
  const unpricedOrder = sql`${unpricedLinesSql()} > 0`;
  const [spentRows, pendingRows] = await allFor(dbx, [
    () =>
      dbx
        .select({ c: o.costCenter, ht: amount, unpriced: sql<number>`(count(*) filter (where ${unpricedOrder}))::int` })
        .from(o)
        .where(
          and(
            eq(o.organizationId, organizationId),
            eq(o.establishmentId, establishmentId),
            inArray(o.status, ["sent", "confirmed", "received"]),
            sql`${orderedDay} between ${monday}::date and ${sunday}::date`,
          ),
        )
        .groupBy(o.costCenter),
    () =>
      dbx
        .select({
          c: o.costCenter,
          ht: sql<string>`coalesce(sum(${o.totalHt}), 0)::text`,
          n: sql<number>`count(*)::int`,
        })
        .from(o)
        .where(
          and(
            eq(o.organizationId, organizationId),
            eq(o.establishmentId, establishmentId),
            eq(o.status, "draft"),
            isNotNull(o.approvalRequestedAt),
          ),
        )
        .groupBy(o.costCenter),
  ]);
  const spent = new Map<CostCenter | null, Money>(
    spentRows.map((r) => [isCostCenter(r.c) ? r.c : null, Money.of(r.ht)]),
  );
  const unpriced = new Map<CostCenter | null, number>(
    spentRows.map((r) => [isCostCenter(r.c) ? r.c : null, r.unpriced]),
  );
  const pending = new Map<CostCenter | null, { ht: Money; n: number }>(
    pendingRows.map((r) => [isCostCenter(r.c) ? r.c : null, { ht: Money.of(r.ht), n: r.n }]),
  );
  return { monday, sunday, spent, unpriced, pending };
}

export interface PosteBudget {
  costCenter: CostCenter;
  label: string;
  gauge: BudgetGauge;
  pendingCount: number;
  /** Commandes de la semaine dont un prix est inconnu : leur montant complet n'est pas dans l'engagé. */
  unpricedCount: number;
}
export interface BudgetBoard {
  establishmentId: string;
  monday: string;
  sunday: string;
  postes: PosteBudget[];
  unassigned: Money;
  anyBudget: boolean;
}

/** Jauges de la semaine d'un établissement, pour Commander, le panier, l'appli COMMANDE et l'historique. */
export async function budgetBoard(
  ctx: AccessContext,
  establishmentId: string,
  now = new Date(),
  dbx: DB = defaultDb,
): Promise<BudgetBoard> {
  assertPermission(ctx, "purchases.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const [budgets, w] = await Promise.all([
    budgetsForUnchecked(ctx.organizationId, establishmentId, dbx),
    weekSpendUnchecked(ctx.organizationId, establishmentId, now, dbx),
  ]);
  const postes = COST_CENTERS.map((c) => ({
    costCenter: c,
    label: COST_CENTER_LABELS[c],
    gauge: budgetGauge(budgets.get(c) ?? null, w.spent.get(c) ?? Money.zero(), w.pending.get(c)?.ht ?? Money.zero()),
    pendingCount: w.pending.get(c)?.n ?? 0,
    unpricedCount: w.unpriced.get(c) ?? 0,
  }));
  return {
    establishmentId,
    monday: w.monday,
    sunday: w.sunday,
    postes,
    unassigned: w.spent.get(null) ?? Money.zero(),
    anyBudget: budgets.size > 0,
  };
}

/** Le poste refusé est nommé : quatre cases dans le même formulaire (C07-254). */
const amountField = (poste: string) =>
  z
    .string()
    .trim()
    .transform((v) => typedNumber(v))
    .refine(
      (v) => v === "" || /^\d{1,9}(\.\d{1,2})?$/.test(v),
      `${poste} : budget invalide, un montant en euros attendu, par exemple 1500 ou 1500,50.`,
    );
const budgetsSchema = z.object(
  Object.fromEntries(COST_CENTERS.map((c) => [c, amountField(COST_CENTER_LABELS[c]).optional()])) as Record<
    CostCenter,
    z.ZodOptional<ReturnType<typeof amountField>>
  >,
);

/** Règle les budgets de la semaine d'un établissement ; champ vide ou 0 = pas de budget pour ce poste. */
export async function saveBudgets(
  ctx: AccessContext,
  establishmentId: string,
  input: Partial<Record<CostCenter, string>>,
  dbx: DB = defaultDb,
) {
  if (!canSetBudgets(ctx)) throw new PermissionDeniedError("purchases.approve");
  await requireEstablishment(ctx, establishmentId, dbx);
  const data = budgetsSchema.parse(input);
  const B = schema.purchaseBudgets;
  await dbx.transaction(async (tx) => {
    const before = await tx
      .select()
      .from(B)
      .where(and(eq(B.organizationId, ctx.organizationId), eq(B.establishmentId, establishmentId)));
    const after: Record<string, string | null> = {};
    for (const c of COST_CENTERS) {
      const v = data[c];
      if (v === undefined) continue;
      if (!v || Money.of(v).isZero()) {
        await tx
          .delete(B)
          .where(
            and(eq(B.organizationId, ctx.organizationId), eq(B.establishmentId, establishmentId), eq(B.costCenter, c)),
          );
        after[c] = null;
      } else {
        await tx
          .insert(B)
          .values({
            organizationId: ctx.organizationId,
            establishmentId,
            costCenter: c,
            weeklyHt: v,
            updatedBy: ctx.userId,
          })
          .onConflictDoUpdate({
            target: [B.establishmentId, B.costCenter],
            set: { weeklyHt: v, updatedBy: ctx.userId, updatedAt: new Date() },
          });
        after[c] = v;
      }
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "purchase_budget.save",
      entityType: "establishment",
      entityId: establishmentId,
      before: Object.fromEntries(before.map((r) => [r.costCenter, r.weeklyHt])),
      after,
    });
  });
}

/**
 * Faut-il une validation pour envoyer cette commande ? Oui si son poste a un budget, que l'engagé de la semaine + son total le
 * dépasse, et que la personne qui l'envoie n'a pas le droit de valider. Renvoie le détail pour le message et l'audit.
 */
export async function approvalCheckUnchecked(
  ctx: AccessContext,
  order: { establishmentId: string; costCenter: string | null; totalHt: string },
  now = new Date(),
  dbx: DB = defaultDb,
) {
  if (!isCostCenter(order.costCenter) || hasPermission(ctx, "purchases.approve")) return null;
  const budgets = await budgetsForUnchecked(ctx.organizationId, order.establishmentId, dbx);
  const budget = budgets.get(order.costCenter) ?? null;
  if (!budget) return null;
  const w = await weekSpendUnchecked(ctx.organizationId, order.establishmentId, now, dbx);
  const spent = w.spent.get(order.costCenter) ?? Money.zero();
  const total = Money.of(order.totalHt);
  if (!needsApproval(budget, spent, total)) return null;
  return { costCenter: order.costCenter, budget, spent, total, over: spent.add(total).sub(budget) };
}

/** Commandes à valider des établissements donnés, les plus anciennes d'abord. */
export async function pendingApprovals(ctx: AccessContext, establishmentIds: string[], dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.view");
  if (!establishmentIds.length) return [];
  const o = O();
  const rows = await dbx
    .select({
      id: o.id,
      establishmentId: o.establishmentId,
      establishmentName: schema.establishments.name,
      supplierName: schema.suppliers.name,
      costCenter: o.costCenter,
      totalHt: o.totalHt,
      expectedDate: o.expectedDate,
      requestedAt: o.approvalRequestedAt,
      requestedBy: schema.users.displayName,
      lines: sql<number>`(select count(*)::int from ${schema.purchaseOrderLines} l where l.order_id = ${o.id})`,
      unpriced: sql<number>`(select count(*)::int from ${schema.purchaseOrderLines} l where l.order_id = ${o.id} and l.unit_price_ht = 0)`,
    })
    .from(o)
    .innerJoin(schema.suppliers, eq(schema.suppliers.id, o.supplierId))
    .innerJoin(schema.establishments, eq(schema.establishments.id, o.establishmentId))
    .leftJoin(schema.users, eq(schema.users.id, o.approvalRequestedBy))
    .where(
      and(
        eq(o.organizationId, ctx.organizationId),
        inArray(o.establishmentId, establishmentIds),
        eq(o.status, "draft"),
        isNotNull(o.approvalRequestedAt),
      ),
    )
    .orderBy(o.approvalRequestedAt);
  return rows.map((r) => ({ ...r, costCenter: isCostCenter(r.costCenter) ? r.costCenter : null }));
}
