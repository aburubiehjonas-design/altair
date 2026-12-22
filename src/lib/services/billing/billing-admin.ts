/** Abonnements vus par le fondateur (Admin ALTAIR) : ce qui rentre, ce qui bloque, et les gestes réservés à la plateforme. */
import { and, eq, isNull } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { Money } from "@/lib/finance/money";
import { writeAudit } from "@/lib/services/core/audit";
import { PlatformActionError, assertPlatformAdmin } from "@/lib/services/platform/platform";
import { MARK, billingState, disputedSince, isLive } from "@/lib/billing/state";
import { paymentReady } from "@/lib/billing/stripe-client";
import { monthly } from "./billing-run";
import { billingAccount, type BillingAccount } from "./offer";
import { refreshService, withAccount, type Tx } from "./subscription-sync";

const B = schema.billingAccounts;

/** Un compte à regarder : facture en retard, paiement contesté ou anomalie. */
const needsLook = (a: BillingAccount) => !!a.alert || !!a.pastDueSince || !!disputedSince(a.disputes);

export async function billingOverview(adminUserId: string, dbx: DB = defaultDb) {
  return withoutTenant(async () => {
    await assertPlatformAdmin(adminUserId, dbx);
    const rows = (
      await dbx
        .select({ a: B, name: schema.organizations.name })
        .from(B)
        .innerJoin(schema.organizations, eq(schema.organizations.id, B.organizationId))
        .where(
          and(
            isNull(schema.organizations.deletedAt),
            eq(schema.organizations.isDemo, false),
            eq(schema.organizations.isTest, false),
          ),
        )
    ).map((r) => ({ ...r, quote: monthly(r.a) }));
    // Compté comme rentrée du mois : abonnement payant en place, sans retard ni suspension.
    const paying = rows.filter((r) => r.a.status === "active" && !needsLook(r.a) && !r.a.collectionPaused);
    return {
      paying: paying.length,
      waiting: rows.filter((r) => r.a.status === "trialing").length,
      monthlyHt: Money.sum(paying.flatMap((r) => (r.quote ? [r.quote.ht] : []))),
      toCheck: rows.filter((r) => needsLook(r.a)).map((r) => ({ id: r.a.organizationId, name: r.name })),
      lastCheck: rows.reduce<Date | null>((d, r) => {
        const c = r.a.stripeCustomerId ? r.a.checkedAt : null;
        return c && (!d || c < d) ? c : d;
      }, null),
    };
  });
}

export async function clientBilling(adminUserId: string, organizationId: string, dbx: DB = defaultDb) {
  return withoutTenant(async () => {
    await assertPlatformAdmin(adminUserId, dbx);
    const account = await billingAccount(organizationId, dbx);
    if (!account) return null;
    return {
      account,
      state: billingState(account, new Date(), paymentReady()),
      quote: isLive(account.status) ? monthly(account) : null,
      disputed: !!disputedSince(account.disputes),
      stripeUrl: account.stripeCustomerId ? `https://dashboard.stripe.com/customers/${account.stripeCustomerId}` : null,
    };
  });
}

type Meta = { ip: string | null };
async function act(
  adminUserId: string,
  organizationId: string,
  action: string,
  meta: Meta,
  dbx: DB,
  fn: (tx: Tx, a: BillingAccount) => Promise<{ set: Partial<typeof B.$inferInsert>; after: object }>,
) {
  await withoutTenant(async () => {
    await assertPlatformAdmin(adminUserId, dbx);
    const done = await withAccount(organizationId, dbx, async (tx, a) => {
      const { set, after } = await fn(tx, a);
      const now = new Date();
      await tx
        .update(B)
        .set({ ...set, updatedAt: now })
        .where(eq(B.organizationId, organizationId));
      await refreshService(tx, organizationId, now);
      await writeAudit(tx, {
        organizationId,
        userId: adminUserId,
        action,
        entityType: "billing_account",
        entityId: organizationId,
        after,
        ip: meta.ip,
      });
      return true;
    });
    if (!done) throw new PlatformActionError("Ce compte n'a pas encore d'offre.");
  });
}

/** Plus longue période gratuite accordée d'un geste : une faute de frappe sur l'année ne donne pas dix ans. */
const MAX_FREE_DAYS = 366;

/** Change la fin de la période gratuite (geste commercial, ou entreprise reconnue à tort comme déjà inscrite). */
export function setFreeUntil(
  adminUserId: string,
  organizationId: string,
  day: string,
  meta: Meta,
  dbx: DB = defaultDb,
) {
  const until = /^\d{4}-\d{2}-\d{2}$/.test(day) ? new Date(`${day}T22:00:00Z`) : null;
  const left = until ? (until.getTime() - Date.now()) / 86_400_000 : NaN;
  if (!until || !(left > 0 && left <= MAX_FREE_DAYS))
    throw new PlatformActionError("Choisissez une date à venir, dans un an au plus.");
  return act(adminUserId, organizationId, "platform.billing_free_until", meta, dbx, async (_tx, a) => {
    if (isLive(a.status))
      throw new PlatformActionError("Ce compte est abonné : la date du premier paiement se change dans Stripe.");
    const { [MARK.reused]: _reused, [MARK.extended]: _extended, ...reminders } = a.reminders;
    return {
      set: { freeUntil: until, reminders: { ...reminders, [MARK.confirmed]: new Date().toISOString() } },
      after: { freeUntil: until.toISOString() },
    };
  });
}

/** Paiement contesté réglé avec le membre (autre virement, geste) : l'accès rouvre. */
export const settleDisputes = (adminUserId: string, organizationId: string, meta: Meta, dbx: DB = defaultDb) =>
  act(adminUserId, organizationId, "platform.billing_dispute_settled", meta, dbx, async (_tx, a) => ({
    set: {
      disputes: Object.fromEntries(Object.entries(a.disputes).map(([id, d]) => [id, { ...d, settled: true }])),
      alert: null,
    },
    after: { disputes: Object.keys(a.disputes) },
  }));

/** Anomalie vue par le fondateur : elle disparaît de l'Admin. */
export const clearBillingAlert = (adminUserId: string, organizationId: string, meta: Meta, dbx: DB = defaultDb) =>
  act(adminUserId, organizationId, "platform.billing_alert_seen", meta, dbx, async (_tx, a) => ({
    set: { alert: null },
    after: { alert: a.alert },
  }));
