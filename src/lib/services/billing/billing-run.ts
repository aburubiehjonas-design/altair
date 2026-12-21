/**
 * Passe automatique de l'offre payante (planificateur) et ouverture de l'offre aux membres déjà inscrits (Admin ALTAIR).
 * Les e-mails partent de la boîte de la plateforme, au propriétaire du compte, une seule fois chacun.
 */
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { writeAudit } from "@/lib/services/core/audit";
import { enqueueMail, platformMail } from "@/lib/services/core/mail";
import { assertPlatformAdmin } from "@/lib/services/platform/platform";
import {
  anniversaryMail,
  firstPaymentMail,
  freeEndedMail,
  freeEndingMail,
  offerNoticeMail,
  paymentFailedMail,
} from "@/lib/mail/billing-messages";
import { GRACE_DAYS, dueFreeReminder, isLive, nextAnniversary } from "@/lib/billing/state";
import { paymentReady } from "@/lib/billing/stripe-client";
import { insertOffer, realAccount, type BillingAccount } from "./offer";
import { endSubscriptionForErasure, syncEstablishments } from "./subscription";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
type Mailbox = NonNullable<Awaited<ReturnType<typeof platformMail>>>;
const B = schema.billingAccounts;
const DAY = 86_400_000;
export const BILLING_MAIL_KIND = "abonnement";

/** Propriétaire à prévenir : le premier inscrit, jamais un accès donné par un groupe. */
async function ownerOf(dbx: DB | Tx, organizationId: string) {
  const [o] = await dbx
    .select({ name: schema.users.displayName, email: schema.users.email })
    .from(schema.memberships)
    .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
    .where(
      and(
        eq(schema.memberships.organizationId, organizationId),
        eq(schema.memberships.role, "owner"),
        eq(schema.memberships.viaGroup, false),
        isNull(schema.users.disabledAt),
      ),
    )
    .orderBy(asc(schema.memberships.createdAt))
    .limit(1);
  return o ?? null;
}

type Notice = {
  key: string;
  mail: (base: { name: string; organization: string; link: string }) => { subject: string; text: string };
};

/** Le message à envoyer maintenant à ce compte, sinon null. */
export function dueNotice(a: BillingAccount, now: Date): Notice | null {
  const once = (n: Notice) => (a.reminders[n.key] ? null : n);
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  if (a.status === "past_due") {
    const since = a.pastDueSince ?? now;
    const until = new Date(since.getTime() + GRACE_DAYS * DAY);
    return once({ key: `impaye:${iso(since)}`, mail: (b) => paymentFailedMail({ ...b, until }) });
  }
  if (isLive(a.status)) {
    if (a.cancelAt) return null;
    if (a.status === "trialing" && a.currentPeriodEnd && a.currentPeriodEnd.getTime() - now.getTime() <= 7 * DAY) {
      const until = a.currentPeriodEnd;
      return once({ key: `premier-paiement:${iso(until)}`, mail: (b) => firstPaymentMail({ ...b, until }) });
    }
    if (a.commitmentStartedAt && a.commitmentStartedAt <= now) {
      const on = nextAnniversary(a.commitmentStartedAt, now);
      if (on.getTime() - now.getTime() <= 30 * DAY)
        return once({ key: `anniversaire:${iso(on)}`, mail: (b) => anniversaryMail({ ...b, on }) });
    }
    return null;
  }
  // Déjà abonné puis arrêté : la fin de la période gratuite est passée depuis longtemps, rien à rappeler.
  if (a.status) return null;
  const key = dueFreeReminder(a.freeUntil, now, a.reminders);
  if (!key) return null;
  return {
    key,
    mail: (b) => (a.freeUntil <= now ? freeEndedMail(b) : freeEndingMail({ ...b, offer: a.offer, until: a.freeUntil })),
  };
}

async function send(tx: Tx, box: Mailbox, a: { organizationId: string; organization: string }, n: Notice, now: Date) {
  const owner = await ownerOf(tx, a.organizationId);
  if (!owner) return false;
  const queued = await enqueueMail(
    tx,
    box.organizationId,
    {
      kind: BILLING_MAIL_KIND,
      to: owner.email,
      ...n.mail({
        name: owner.name,
        organization: a.organization,
        link: `${box.cfg.appUrl}/administration/abonnement`,
      }),
    },
    box.cfg,
  );
  if (!queued) return false;
  await tx
    .update(B)
    .set({ reminders: sql`${B.reminders} || ${JSON.stringify({ [n.key]: now.toISOString() })}::jsonb` })
    .where(eq(B.organizationId, a.organizationId));
  return true;
}

/** Planificateur : rappels, nombre d'établissements facturés, abonnement arrêté pour un compte en cours de suppression. */
export async function runBilling(now = new Date(), dbx: DB = defaultDb) {
  const r = { mails: 0, quantities: 0, failed: 0 };
  // Tant que le paiement n'est pas ouvert, personne n'est coupé : annoncer une fin d'accès serait faux.
  if (!paymentReady()) return r;
  return withoutTenant(async () => {
    const box = await platformMail(dbx);
    const rows = await dbx
      .select({
        a: B,
        organization: schema.organizations.name,
        suspendedAt: schema.organizations.suspendedAt,
        closureRequestedAt: schema.organizations.closureRequestedAt,
      })
      .from(B)
      .innerJoin(schema.organizations, eq(schema.organizations.id, B.organizationId))
      .where(and(isNull(schema.organizations.deletedAt), eq(schema.organizations.isTest, false)));
    for (const { a, organization, suspendedAt, closureRequestedAt } of rows) {
      try {
        // Suppression décidée par ALTAIR (compte fermé à tous) : plus aucun prélèvement pendant les 30 jours d'attente.
        if (suspendedAt && closureRequestedAt) {
          await endSubscriptionForErasure(a.organizationId, dbx);
          continue;
        }
        if (await syncEstablishments(a, dbx)) r.quantities++;
        const n = suspendedAt || closureRequestedAt || !box ? null : dueNotice(a, now);
        if (n && box && (await dbx.transaction((tx) => send(tx, box, { ...a, organization }, n, now)))) r.mails++;
      } catch (e) {
        r.failed++;
        console.error("[abonnement] passe en échec", a.organizationId, e);
      }
    }
    return r;
  });
}

/** Membres inscrits avant l'offre payante et pas encore passés dessus. */
export async function membersWithoutOffer(adminUserId: string, dbx: DB = defaultDb) {
  return withoutTenant(async () => {
    await assertPlatformAdmin(adminUserId, dbx);
    return dbx
      .select({ id: schema.organizations.id, name: schema.organizations.name })
      .from(schema.organizations)
      .leftJoin(B, eq(B.organizationId, schema.organizations.id))
      .where(and(realAccount(dbx), isNull(B.organizationId)))
      .orderBy(asc(schema.organizations.createdAt));
  });
}

/**
 * Geste du fondateur : les membres déjà inscrits reçoivent l'offre de lancement (6 mois à partir d'aujourd'hui) et un
 * e-mail d'information. Tous la gardent, même au-delà de dix : ils étaient là avant l'offre payante.
 */
export async function openOfferToMembers(
  adminUserId: string,
  meta: { ip: string | null },
  dbx: DB = defaultDb,
  now = new Date(),
): Promise<{ members: number; mails: number; mailOrganizationId: string | null }> {
  const members = await membersWithoutOffer(adminUserId, dbx);
  return withoutTenant(async () => {
    const box = await platformMail(dbx);
    let done = 0,
      mails = 0;
    for (const m of members)
      await dbx.transaction(async (tx) => {
        if (!(await insertOffer(tx, m.id, "lancement", now))) return;
        done++;
        const [a] = await tx.select({ until: B.freeUntil }).from(B).where(eq(B.organizationId, m.id));
        const notice: Notice = { key: "annonce", mail: (b) => offerNoticeMail({ ...b, until: a!.until }) };
        if (box && (await send(tx, box, { organizationId: m.id, organization: m.name }, notice, now))) mails++;
      });
    await writeAudit(dbx, {
      organizationId: null,
      userId: adminUserId,
      action: "platform.billing_open",
      entityType: "platform_settings",
      entityId: "1",
      after: { members: done, mails },
      ip: meta.ip,
    });
    return { members: done, mails, mailOrganizationId: box?.organizationId ?? null };
  });
}
