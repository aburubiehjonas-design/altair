/**
 * État réel de la transmission des commandes au fournisseur (audit Achats du 18/12/2026, AC-01 et AC-02, v0.587).
 * Lit la file d'envoi (email_outbox) pour les commandes données ; règles dans src/lib/purchasing/order-mail-state.ts.
 * Chaque fonction : permission, filtrage organization_id ; lecture seule (aucune écriture, donc pas de journal).
 */
import { and, desc, eq, gt, inArray, isNotNull } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import {
  needsTransmission,
  orderMailState,
  type OrderMailState,
  type OutboxRow,
} from "@/lib/purchasing/order-mail-state";

export type OrderMailInput = {
  id: string;
  status: string;
  number: string | null;
  emailedTo: string | null;
  emailedAt: Date | null;
  emailOutboxIds: string[] | null;
};

/** État de transmission de chaque commande (null : rien à dire, brouillon, annulée…). */
export async function orderMailStates(
  ctx: AccessContext,
  orders: readonly OrderMailInput[],
  dbx: DB = defaultDb,
): Promise<Map<string, OrderMailState | null>> {
  assertPermission(ctx, "purchases.view");
  const ids = [...new Set(orders.flatMap((o) => o.emailOutboxIds ?? []))];
  const o = schema.emailOutbox;
  const rows = ids.length
    ? await dbx
        .select({
          id: o.id,
          status: o.status,
          toEmail: o.toEmail,
          sentAt: o.sentAt,
          attempts: o.attempts,
          lastError: o.lastError,
          nextAttemptAt: o.nextAttemptAt,
        })
        .from(o)
        .where(and(eq(o.organizationId, ctx.organizationId), inArray(o.id, ids)))
    : [];
  const byId = new Map<string, OutboxRow>(rows.map((r) => [r.id, r]));
  return new Map(
    orders.map((x) => [
      x.id,
      orderMailState(
        x,
        (x.emailOutboxIds ?? []).map((i) => byId.get(i)).filter((r): r is OutboxRow => !!r),
      ),
    ]),
  );
}

/** Une commande dont le fournisseur n'a peut-être pas connaissance (accueil Achats, « À faire maintenant »). */
export interface OrderToTransmit {
  id: string;
  number: string;
  supplierName: string;
  supplierPhone: string | null;
  establishmentName: string;
  state: OrderMailState;
}

/** Commandes envoyées des 14 derniers jours, ni confirmées ni livrées, qui ne sont pas parties chez le fournisseur. */
export async function ordersToTransmit(
  ctx: AccessContext,
  establishmentIds: string[],
  now = new Date(),
  dbx: DB = defaultDb,
): Promise<OrderToTransmit[]> {
  assertPermission(ctx, "purchases.view");
  if (!establishmentIds.length) return [];
  const p = schema.purchaseOrders;
  const rows = await dbx
    .select({
      order: {
        id: p.id,
        status: p.status,
        number: p.number,
        emailedTo: p.emailedTo,
        emailedAt: p.emailedAt,
        emailOutboxIds: p.emailOutboxIds,
      },
      supplierName: schema.suppliers.name,
      supplierPhone: schema.suppliers.phone,
      establishmentName: schema.establishments.name,
    })
    .from(p)
    .innerJoin(schema.suppliers, eq(schema.suppliers.id, p.supplierId))
    .innerJoin(schema.establishments, eq(schema.establishments.id, p.establishmentId))
    .where(
      and(
        eq(p.organizationId, ctx.organizationId),
        inArray(p.establishmentId, establishmentIds),
        eq(p.status, "sent"),
        isNotNull(p.number),
        gt(p.orderedAt, new Date(now.getTime() - 14 * 86_400_000)),
      ),
    )
    .orderBy(desc(p.orderedAt))
    .limit(50);
  const states = await orderMailStates(
    ctx,
    rows.map((r) => r.order),
    dbx,
  );
  return rows.flatMap((r) => {
    const state = states.get(r.order.id) ?? null;
    return state && needsTransmission(state)
      ? [
          {
            id: r.order.id,
            number: r.order.number!,
            supplierName: r.supplierName,
            supplierPhone: r.supplierPhone,
            establishmentName: r.establishmentName,
            state,
          },
        ]
      : [];
  });
}
