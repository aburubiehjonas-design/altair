/**
 * Offre d'un compte : places restantes de l'offre de lancement, attribution à l'inscription, droit d'accès.
 * Aucun appel réseau ici : l'abonnement et le paiement sont dans `subscription.ts`.
 */
import { and, count, eq, exists, isNull, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { writeAudit } from "@/lib/services/core/audit";
import { LAUNCH_PLACES, OFFER_MONTHS, type BillingOffer } from "@/lib/billing/pricing";
import { MARK, addMonths, billingState, type BillingState } from "@/lib/billing/state";
import { paymentReady } from "@/lib/billing/stripe-client";
import { earlierTrial, rememberTrial } from "./trials";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
const B = schema.billingAccounts;

/** Verrou des attributions : deux confirmations au même instant ne prennent jamais la même dernière place. */
const OFFER_LOCK_KEY = 74_102_027;

/** Vrais comptes : ni démonstration, ni société de test, ni compte supprimé, ni inscription jamais confirmée. */
export const realAccount = (dbx: DB | Tx) => {
  const o = schema.organizations;
  return and(
    eq(o.isDemo, false),
    eq(o.isTest, false),
    isNull(o.deletedAt),
    exists(
      dbx
        .select({ one: sql`1` })
        .from(schema.memberships)
        .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
        .where(
          and(
            eq(schema.memberships.organizationId, o.id),
            eq(schema.memberships.role, "owner"),
            eq(schema.users.emailVerificationPending, false),
          ),
        ),
    ),
  );
};

/** Nombre actuel de comptes : c'est lui qui décide des places restantes affichées sur le site. */
export async function countRealAccounts(dbx: DB | Tx = defaultDb): Promise<number> {
  // Traitement de la plateforme : compte volontairement toutes les organisations (ADR-180).
  return withoutTenant(async () => {
    const [r] = await dbx.select({ n: count() }).from(schema.organizations).where(realAccount(dbx));
    return r?.n ?? 0;
  });
}

/**
 * Attribue son offre à un compte qui vient de confirmer son adresse, dans la transaction de la confirmation.
 * Le compte est déjà compté : il est parmi les dix premiers si le total ne dépasse pas dix. Une entreprise qui a déjà eu
 * une période gratuite avec un autre compte n'en reçoit pas une seconde : elle garde la date de la première.
 */
export async function grantOffer(tx: Tx, organizationId: string, now = new Date()): Promise<BillingOffer | null> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(${OFFER_LOCK_KEY})`);
  // Les empreintes appartiennent à tous les comptes (ADR-180).
  return withoutTenant(async () => {
    const earlier = await earlierTrial(tx, organizationId);
    const offer: BillingOffer = !earlier && (await countRealAccounts(tx)) <= LAUNCH_PLACES ? "lancement" : "essai";
    return (await insertOffer(tx, organizationId, offer, now, { earlier })) ? offer : null;
  });
}

/** Crée la fiche d'offre ; false si le compte en a déjà une (jamais remplacée). */
export async function insertOffer(
  tx: Tx,
  organizationId: string,
  offer: BillingOffer,
  now: Date,
  opts: { earlier?: Date | null; confirmed?: boolean } = {},
): Promise<boolean> {
  const full = addMonths(now, OFFER_MONTHS[offer]);
  const freeUntil = opts.earlier && opts.earlier < full ? opts.earlier : full;
  const mark = opts.earlier ? MARK.reused : opts.confirmed ? MARK.confirmed : null;
  const [row] = await tx
    .insert(B)
    .values({ organizationId, offer, freeUntil, reminders: mark ? { [mark]: now.toISOString() } : {} })
    .onConflictDoNothing()
    .returning({ id: B.organizationId });
  if (!row) return false;
  await rememberTrial(tx, organizationId, freeUntil);
  await writeAudit(tx, {
    organizationId,
    userId: null,
    action: "billing.offer",
    entityType: "billing_account",
    entityId: organizationId,
    after: { offer, freeUntil: freeUntil.toISOString(), ...(opts.earlier ? { alreadyUsed: true } : {}) },
  });
  return true;
}

export type BillingAccount = typeof B.$inferSelect;

export async function billingAccount(organizationId: string, dbx: DB | Tx = defaultDb): Promise<BillingAccount | null> {
  const [row] = await dbx.select().from(B).where(eq(B.organizationId, organizationId)).limit(1);
  return row ?? null;
}

/** Droit d'accès du compte (null : pas concerné par l'offre payante). */
export async function accountBillingState(
  org: { id: string; isDemo: boolean; isTest: boolean },
  now = new Date(),
  dbx: DB = defaultDb,
): Promise<BillingState | null> {
  if (org.isDemo || org.isTest) return null;
  return billingState(await billingAccount(org.id, dbx), now, paymentReady());
}
