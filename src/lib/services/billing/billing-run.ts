/**
 * Passe automatique de l'offre payante (planificateur) et ouverture de l'offre aux membres déjà inscrits (Admin ALTAIR).
 * Les e-mails partent de la boîte de la plateforme, au propriétaire du compte, une seule fois chacun.
 */
import { createHash } from "node:crypto";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { writeAudit } from "@/lib/services/core/audit";
import { enqueueMail, platformMail } from "@/lib/services/core/mail";
import { assertPlatformAdmin } from "@/lib/services/platform/platform";
import {
  billingAlertMail,
  establishmentsMail,
  firstPaymentMail,
  freeEndedMail,
  freeEndingMail,
  missingEstablishmentMail,
  offerNoticeMail,
  paymentCutMail,
  paymentFailedMail,
} from "@/lib/mail/billing-messages";
import { isPackCode } from "@/lib/modules/packs";
import { quote, type Quote } from "@/lib/billing/pricing";
import {
  GRACE_DAYS,
  MARK,
  billingState,
  disputedSince,
  dueFreeReminder,
  isLive,
  warnedOfEnd,
} from "@/lib/billing/state";
import { paymentReady, stripeRequest } from "@/lib/billing/stripe-client";
import { billingAccount, grantOffer, insertOffer, realAccount, type BillingAccount } from "./offer";
import { endSubscriptionForErasure, pauseCollection, stopAll, syncEstablishments } from "./subscription";
import { payersOf, raiseAlert, reconcile, recordDispute, refreshService, withAccount } from "./subscription-sync";
import { earlierTrial, purgeOldTrials, rememberTrial } from "./trials";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
type Mailbox = NonNullable<Awaited<ReturnType<typeof platformMail>>>;
const B = schema.billingAccounts;
const DAY = 86_400_000;
/** Second rappel d'un paiement refusé, avant la coupure. */
const LAST_CALL_DAYS = 3;
/** Vérification complète de chaque compte auprès de Stripe : une fois par jour. */
const CHECK_EVERY_MS = 20 * 3_600_000;
/** Compte coupé pour impayé : l'abonnement s'arrête avant que Stripe n'émette la facture d'un mois inutilisable. */
const STOP_BEFORE_MS = 2 * DAY;
/** Compte que la vérification du jour n'arrive plus à relire : le fondateur est prévenu après deux jours. */
const UNREAD_MS = 2 * DAY;
/** Jours laissés à un membre qui n'a pas pu être prévenu avant la fin de sa période gratuite. */
const NOTICE_DAYS = 7;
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
  const disputed = disputedSince(a.disputes);
  const since = disputed ?? a.pastDueSince;
  if (!since && a.missingSince && isLive(a.status) && !a.cancelAt) {
    const until = new Date(a.missingSince.getTime() + GRACE_DAYS * DAY);
    const key = `sans-abonnement${now >= until ? "-coupe" : until.getTime() - now.getTime() <= LAST_CALL_DAYS * DAY ? "-rappel" : ""}`;
    return once({
      key: `${key}:${iso(a.missingSince)}`,
      mail: (b) => missingEstablishmentMail({ ...b, until, cut: now >= until }),
    });
  }
  if (since) {
    const until = new Date(since.getTime() + GRACE_DAYS * DAY);
    const dispute = !!disputed;
    const kind = dispute ? "litige" : "impaye";
    if (now >= until || !isLive(a.status))
      return once({ key: `${kind}-coupe:${iso(since)}`, mail: (b) => paymentCutMail({ ...b, dispute }) });
    const last = until.getTime() - now.getTime() <= LAST_CALL_DAYS * DAY;
    return once({
      key: `${kind}${last ? "-rappel" : ""}:${iso(since)}`,
      mail: (b) => paymentFailedMail({ ...b, until, dispute }),
    });
  }
  if (isLive(a.status)) {
    if (a.cancelAt) return null;
    if (a.status === "trialing" && a.currentPeriodEnd && a.currentPeriodEnd.getTime() - now.getTime() <= 7 * DAY) {
      const until = a.currentPeriodEnd;
      return once({
        key: `premier-paiement:${iso(until)}`,
        mail: (b) => firstPaymentMail({ ...b, until, amount: monthly(a) }),
      });
    }
    return null;
  }
  // Déjà abonné puis arrêté : la fin de la période gratuite est passée depuis longtemps, rien à rappeler.
  if (a.status) return null;
  const key = dueFreeReminder(a.freeUntil, now, a.reminders);
  if (!key) return null;
  const reused = !!a.reminders[MARK.reused];
  return {
    key,
    mail: (b) =>
      a.freeUntil <= now
        ? freeEndedMail({ ...b, reused })
        : freeEndingMail({ ...b, offer: a.offer, until: a.freeUntil, reused }),
  };
}

/** Prix mensuel réellement facturé, hors taxes et toutes taxes comprises ; null si l'abonnement est illisible. */
export function monthly(a: BillingAccount): Quote | null {
  const packs = (a.packs ?? []).filter(isPackCode);
  return packs.length && a.establishments ? quote(packs, a.establishments, undefined, a.unitCents) : null;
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
  await mark(tx, a.organizationId, n.key, now);
  return true;
}

const mark = (tx: Tx, organizationId: string, key: string, now: Date) =>
  tx
    .update(B)
    .set({ reminders: sql`${B.reminders} || ${JSON.stringify({ [key]: now.toISOString() })}::jsonb` })
    .where(eq(B.organizationId, organizationId));

type Org = { suspendedAt: Date | null; closureRequestedAt: Date | null };

/** Tout ce qui concerne l'argent d'un compte. Chaque étape verrouille la fiche ; renvoie le nombre d'établissements modifié. */
async function runAccount(id: string, org: Org, now: Date, dbx: DB): Promise<number | null> {
  // Suspendu par ALTAIR : aucun mois facturé pendant la suspension ; repris dès la réactivation.
  await withAccount(id, dbx, (tx, a) => pauseCollection(tx, a, !!org.suspendedAt, now));
  await withAccount(id, dbx, async (tx, a) => {
    if (a.checkedAt && now.getTime() - a.checkedAt.getTime() < CHECK_EVERY_MS) return;
    await checkTrial(tx, a, now);
    await reconcile(tx, a, now);
  });
  if (org.suspendedAt) return null;
  const changed = await withAccount(id, dbx, (tx, a) => syncEstablishments(tx, a, now));
  await withAccount(id, dbx, async (tx, a) => {
    const state = billingState(a, now, true);
    if (state?.kind === "coupe" && isLive(a.status)) {
      const next = a.currentPeriodEnd?.getTime() ?? 0;
      if (state.reason === "litige" || next - now.getTime() < STOP_BEFORE_MS) await stopAll(tx, a, now);
    }
    // Fin de période jamais annoncée (paiement ouvert après coup) : sept jours et un rappel, une seule fois.
    if (!a.status && a.freeUntil <= now && !warnedOfEnd(a))
      await tx
        .update(B)
        .set({
          freeUntil: new Date(now.getTime() + NOTICE_DAYS * DAY),
          reminders: { ...a.reminders, [MARK.extended]: now.toISOString() },
        })
        .where(eq(B.organizationId, id));
    await refreshService(tx, id, now);
  });
  return changed;
}

/** SIREN ou restaurant ajouté après l'inscription, déjà connu d'un compte plus ancien : la période gratuite est la sienne. */
async function checkTrial(tx: Tx, a: BillingAccount, now: Date) {
  if (a.status || a.freeUntil <= now || a.reminders[MARK.reused] || a.reminders[MARK.confirmed]) return;
  const earlier = await earlierTrial(tx, a.organizationId);
  if (!earlier) return rememberTrial(tx, a.organizationId, a.freeUntil);
  const freeUntil = new Date(Math.max(earlier.getTime(), now.getTime() + NOTICE_DAYS * DAY));
  if (freeUntil >= a.freeUntil) return;
  await tx
    .update(B)
    .set({ freeUntil, reminders: { ...a.reminders, [MARK.reused]: now.toISOString() } })
    .where(eq(B.organizationId, a.organizationId));
  await writeAudit(tx, {
    organizationId: a.organizationId,
    userId: null,
    action: "billing.trial_reused",
    entityType: "billing_account",
    entityId: a.organizationId,
    before: { freeUntil: a.freeUntil.toISOString() },
    after: { freeUntil: freeUntil.toISOString() },
  });
}

/** L'offre a été donnée aux membres déjà inscrits : depuis, tout compte sans fiche est un oubli et reçoit la sienne. */
async function catchMissingOffers(dbx: DB, now: Date) {
  const [opened] = await dbx
    .select({ id: schema.auditLog.id })
    .from(schema.auditLog)
    .where(eq(schema.auditLog.action, OPENED))
    .limit(1);
  if (!opened) return;
  const missing = await dbx
    .select({ id: schema.organizations.id })
    .from(schema.organizations)
    .leftJoin(B, eq(B.organizationId, schema.organizations.id))
    .where(and(realAccount(dbx), isNull(B.organizationId)));
  for (const m of missing) await dbx.transaction((tx) => grantOffer(tx, m.id, now));
}
const OPENED = "platform.billing_open";

/** Paiements contestés de la semaine, au cas où l'événement se serait perdu ; une fois par jour et par serveur. */
let disputesReadAt = 0;
async function readDisputes(now: Date, dbx: DB) {
  if (Math.abs(now.getTime() - disputesReadAt) < CHECK_EVERY_MS) return;
  const since = Math.floor((now.getTime() - 7 * DAY) / 1000);
  const list = await stripeRequest<{ data: { id: string }[] }>("GET", "/disputes", {
    created: { gte: since },
    limit: 100,
  });
  for (const d of list.data) await recordDispute(d.id, dbx);
  disputesReadAt = now.getTime();
}

/** Anomalie notée sur un compte : un e-mail au fondateur, sur la boîte de la plateforme, une fois par anomalie. */
async function mailAlert(tx: Tx, box: Mailbox, a: BillingAccount, organization: string, now: Date) {
  if (!a.alert) return;
  const key = `alerte:${createHash("sha256").update(a.alert).digest("hex").slice(0, 12)}`;
  if (a.reminders[key]) return;
  const link = `${box.cfg.appUrl}/plateforme/${a.organizationId}`;
  const mail = {
    kind: BILLING_MAIL_KIND,
    to: box.cfg.address,
    ...billingAlertMail({ organization, text: a.alert, link }),
  };
  if (await enqueueMail(tx, box.organizationId, mail, box.cfg)) await mark(tx, a.organizationId, key, now);
}

/** Compte en erreur à chaque passe : sans cette alerte, un impayé pourrait passer inaperçu. */
async function alertUnread(id: string, organization: string, box: Mailbox | null, now: Date, dbx: DB) {
  await withAccount(id, dbx, async (tx, a) => {
    if (now.getTime() - (a.checkedAt ?? a.createdAt).getTime() < UNREAD_MS) return;
    await raiseAlert(
      tx,
      id,
      "Ce compte n'a pas pu être vérifié auprès de Stripe depuis deux jours : un paiement manqué pourrait passer inaperçu. Demandez à Claude de regarder.",
    );
    const [fresh] = await tx.select().from(B).where(eq(B.organizationId, id));
    if (box) await mailAlert(tx, box, fresh!, organization, now);
  });
}

/**
 * Planificateur : vérification auprès de Stripe, établissements facturés, coupure et réouverture, rappels. Un compte en
 * erreur n'arrête pas les autres ; il est repris à la passe suivante.
 */
export async function runBilling(now = new Date(), dbx: DB = defaultDb) {
  const r = { mails: 0, quantities: 0, failed: 0 };
  // Tant que le paiement n'est pas ouvert, personne n'est coupé : annoncer une fin d'accès serait faux.
  if (!paymentReady()) return r;
  const attempt = async (what: string, fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (e) {
      r.failed++;
      console.error("[abonnement] passe en échec", what, e);
    }
  };
  return withoutTenant(async () => {
    await attempt("offres manquantes", () => catchMissingOffers(dbx, now));
    await attempt("contestations", () => readDisputes(now, dbx));
    await attempt("empreintes", () => purgeOldTrials(dbx, now));
    const box = await platformMail(dbx);
    const rows = await dbx
      .select({
        id: B.organizationId,
        organization: schema.organizations.name,
        suspendedAt: schema.organizations.suspendedAt,
        closureRequestedAt: schema.organizations.closureRequestedAt,
      })
      .from(B)
      .innerJoin(schema.organizations, eq(schema.organizations.id, B.organizationId))
      .where(
        and(
          isNull(schema.organizations.deletedAt),
          eq(schema.organizations.isTest, false),
          eq(schema.organizations.isDemo, false),
        ),
      );
    for (const { id, organization, ...org } of rows) {
      await attempt(id, async () => {
        const before = await billingAccount(id, dbx);
        // Suppression décidée par ALTAIR (compte fermé à tous) : plus aucun prélèvement pendant les 30 jours d'attente.
        if (org.suspendedAt && org.closureRequestedAt) {
          const open = before && (await payersOf(dbx, id)).some((p) => p.checkoutSessionId);
          if (before && (isLive(before.status) || open)) await endSubscriptionForErasure(id, dbx);
          return;
        }
        const establishments = await runAccount(id, org, now, dbx);
        if (establishments) r.quantities++;
        if (!box) return;
        await withAccount(id, dbx, async (tx, a) => {
          await mailAlert(tx, box, a, organization, now);
          if (org.suspendedAt || org.closureRequestedAt) return;
          const to = { organizationId: id, organization };
          if (establishments) {
            const notice: Notice = {
              key: `etablissements:${now.toISOString()}`,
              mail: (b) =>
                establishmentsMail({ ...b, establishments, amount: monthly(a), free: a.status === "trialing" }),
            };
            if (await send(tx, box, to, notice, now)) r.mails++;
          }
          const n = dueNotice(a, now);
          if (n && (await send(tx, box, to, n, now))) r.mails++;
        });
      });
      await attempt(`${id} : relecture`, () => alertUnread(id, organization, box, now, dbx));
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
        if (!(await insertOffer(tx, m.id, "lancement", now, { confirmed: true }))) return;
        done++;
        const [a] = await tx.select({ until: B.freeUntil }).from(B).where(eq(B.organizationId, m.id));
        const notice: Notice = { key: "annonce", mail: (b) => offerNoticeMail({ ...b, until: a!.until }) };
        if (box && (await send(tx, box, { organizationId: m.id, organization: m.name }, notice, now))) mails++;
      });
    await writeAudit(dbx, {
      organizationId: null,
      userId: adminUserId,
      action: OPENED,
      entityType: "platform_settings",
      entityId: "1",
      after: { members: done, mails },
      ip: meta.ip,
    });
    return { members: done, mails, mailOrganizationId: box?.organizationId ?? null };
  });
}
