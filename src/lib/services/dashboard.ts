/**
 * Centre de commande : tuiles des autres modules (trésorerie, factures à payer, réservations du jour, avis clients),
 * calculées par les services de chaque module (droits, cloisonnement) et additionnées en Decimal sur le périmètre choisi.
 * Une tuile dont le rôle n'a pas le droit vaut null (non affichée) ; une donnée absente reste null (« Donnée manquante »).
 */
import { db as defaultDb, type DB } from "@/lib/db/pool";
import { hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { Money } from "@/lib/finance";
import { treasury } from "./bank";
import { dayAgenda } from "./reservations";
import { listReviews } from "./reputation";

export interface BankTile { balance: string | null; payables: string | null; overdue: number; covered: number; total: number; lastOperation: string | null }
export interface BookingTile { count: number; covers: number; pending: number; withServices: number; total: number }
export interface ReviewTile { average: string | null; count: number; unanswered: number; lateNegative: number }

export async function dashboardTiles(ctx: AccessContext, establishmentIds: string[], selection: string | "all", today: string, dbx: DB = defaultDb) {
  const can = (p: Parameters<typeof hasPermission>[1]) => hasPermission(ctx.role, p);

  let bank: BankTile | null = null;
  if (can("bank.view") && establishmentIds.length) {
    const all = await Promise.all(establishmentIds.map((id) => treasury(ctx, id, today, 30, { includeSales: false }, dbx)));
    const ok = all.filter((t) => t.hasData);
    const lastOp = ok.map((t) => t.figures.balance.period.to).sort().at(-1) ?? null;
    bank = {
      balance: ok.length ? Money.sum(ok.map((t) => Money.of(t.start))).toFixed() : null,
      payables: ok.length ? Money.sum(ok.map((t) => Money.of(t.totals.invoices).negate())).toFixed() : null,
      overdue: ok.reduce((a, t) => a + t.invoices.filter((i) => i.overdue).length, 0),
      covered: ok.length, total: establishmentIds.length, lastOperation: lastOp,
    };
  }

  let bookings: BookingTile | null = null;
  if (can("reservations.view") && establishmentIds.length) {
    const days = await Promise.all(establishmentIds.map((id) => dayAgenda(ctx, id, today, dbx)));
    bookings = {
      count: days.reduce((a, d) => a + d.totals.count, 0), covers: days.reduce((a, d) => a + d.totals.covers, 0), pending: days.reduce((a, d) => a + d.totals.pending, 0),
      withServices: days.filter((d) => d.hasServices).length, total: days.length,
    };
  }

  let reviews: ReviewTile | null = null;
  if (can("reviews.view") && establishmentIds.length) {
    const { stats } = await listReviews(ctx, { selection }, today, dbx);
    reviews = { average: stats.average, count: stats.count, unanswered: stats.unanswered, lateNegative: stats.lateNegative };
  }

  return { bank, bookings, reviews };
}
