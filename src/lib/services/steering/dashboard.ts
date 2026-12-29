/**
 * Centre de commande : tuiles des autres modules (activité du jour, trésorerie, factures à payer, réservations du jour, avis clients),
 * calculées par les services de chaque module (droits, cloisonnement) et additionnées en Decimal sur le périmètre choisi.
 * Une tuile dont le rôle n'a pas le droit vaut null (non affichée) ; une donnée absente reste null (« Donnée manquante »).
 */
import { and, asc, eq, inArray, lte } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { Money } from "@/lib/finance";
import { treasury } from "@/lib/services/finance/bank-tresorerie";
import { dayAgenda } from "@/lib/services/reservations/reservations-agenda";
import { reviewFigures } from "@/lib/services/marketing/reputation-lecture";
import { dayBoard } from "@/lib/services/team/clock-tableaux";
import { dayTasks } from "@/lib/services/steering/tasks";

export interface BankTile {
  balance: string | null;
  payables: string | null;
  overdue: number;
  covered: number;
  total: number;
  lastOperation: string | null;
}
export interface BookingTile {
  count: number;
  covers: number;
  pending: number;
  withServices: number;
  total: number;
}
/** Tuile « Activité » : qui est là, quelles livraisons arrivent, où en sont les tâches du jour (aucune saisie : pointeuse, commandes, tâches). */
export interface ActivityTile {
  present: number | null;
  onBreak: number;
  planned: number | null;
  deliveries: number | null;
  lateDeliveries: number;
  nextSuppliers: string[];
  tasksDone: number | null;
  tasksTotal: number;
  tasksLate: number;
}
export interface ReviewTile {
  average: string | null;
  count: number;
  unanswered: number;
  lateNegative: number;
}

export async function dashboardTiles(
  ctx: AccessContext,
  establishmentIds: string[],
  selection: string | "all",
  today: string,
  dbx: DB = defaultDb,
) {
  const can = (p: Parameters<typeof hasPermission>[1]) => hasPermission(ctx, p);

  let bank: BankTile | null = null;
  if (can("bank.view") && establishmentIds.length) {
    const all = await Promise.all(
      establishmentIds.map((id) => treasury(ctx, id, today, 30, { includeSales: false }, dbx)),
    );
    const ok = all.filter((t) => t.hasData);
    const lastOp =
      ok
        .map((t) => t.figures.balance.period.to)
        .sort()
        .at(-1) ?? null;
    bank = {
      balance: ok.length ? Money.sum(ok.map((t) => Money.of(t.start))).toFixed() : null,
      payables: ok.length ? Money.sum(ok.map((t) => Money.of(t.totals.invoices).negate())).toFixed() : null,
      overdue: ok.reduce((a, t) => a + t.invoices.filter((i) => i.overdue).length, 0),
      covered: ok.length,
      total: establishmentIds.length,
      lastOperation: lastOp,
    };
  }

  let bookings: BookingTile | null = null;
  if (can("reservations.view") && establishmentIds.length) {
    const days = await Promise.all(establishmentIds.map((id) => dayAgenda(ctx, id, today, dbx)));
    bookings = {
      count: days.reduce((a, d) => a + d.totals.count, 0),
      covers: days.reduce((a, d) => a + d.totals.covers, 0),
      pending: days.reduce((a, d) => a + d.totals.pending, 0),
      withServices: days.filter((d) => d.hasServices).length,
      total: days.length,
    };
  }

  let reviews: ReviewTile | null = null;
  if (can("reviews.view") && establishmentIds.length) {
    const stats = await reviewFigures(ctx, selection, today, dbx);
    reviews = {
      average: stats.average,
      count: stats.count,
      unanswered: stats.unanswered,
      lateNegative: stats.lateNegative,
    };
  }

  let activity: ActivityTile | null = null;
  if ((can("clock.view") || can("purchases.view") || can("tasks.view")) && establishmentIds.length) {
    const now = new Date();
    const boards = can("clock.view")
      ? await Promise.all(establishmentIds.map((id) => dayBoard(ctx, id, today, now, dbx)))
      : null;
    let deliveries: number | null = null;
    let lateDeliveries = 0;
    let nextSuppliers: string[] = [];
    if (can("purchases.view")) {
      const rows = await dbx
        .select({ expected: schema.purchaseOrders.expectedDate, supplier: schema.suppliers.name })
        .from(schema.purchaseOrders)
        .innerJoin(schema.suppliers, eq(schema.suppliers.id, schema.purchaseOrders.supplierId))
        .where(
          and(
            eq(schema.purchaseOrders.organizationId, ctx.organizationId),
            inArray(schema.purchaseOrders.establishmentId, establishmentIds),
            inArray(schema.purchaseOrders.status, ["sent", "confirmed"]),
            lte(schema.purchaseOrders.expectedDate, today),
          ),
        )
        .orderBy(asc(schema.suppliers.name));
      deliveries = rows.filter((r) => r.expected === today).length;
      lateDeliveries = rows.filter((r) => r.expected < today).length;
      nextSuppliers = [...new Set(rows.filter((r) => r.expected === today).map((r) => r.supplier))].slice(0, 3);
    }
    const tasks = can("tasks.view")
      ? await Promise.all(establishmentIds.map((id) => dayTasks(ctx, id, now, today, dbx)))
      : null;
    activity = {
      present: boards ? boards.reduce((a, b) => a + b.present, 0) : null,
      onBreak: boards ? boards.reduce((a, b) => a + b.onBreak, 0) : 0,
      planned: boards ? boards.reduce((a, b) => a + b.rows.filter((r) => r.shifts.length > 0).length, 0) : null,
      deliveries,
      lateDeliveries,
      nextSuppliers,
      tasksDone: tasks ? tasks.reduce((a, t) => a + t.done, 0) : null,
      tasksTotal: tasks ? tasks.reduce((a, t) => a + t.tasks.length, 0) : 0,
      tasksLate: tasks ? tasks.reduce((a, t) => a + t.late, 0) : 0,
    };
  }

  return { bank, bookings, reviews, activity };
}
