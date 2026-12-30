/**
 * Newsletter jamais partie (C04-276) : boîte Gmail déliée ou en panne pendant l'envoi. Les e-mails en échec ne peuvent être
 * renvoyés que pendant 7 jours, et rien ne le disait. La page « Derniers e-mails » n'en montre que 30, tous sujets mêlés.
 */
import { and, desc, eq, gt, inArray, isNull, lte, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { DomainError } from "@/lib/errors";
import { pluriel } from "@/lib/format/pluriel";
import { CLAIM_MIN, PASSE_MIN } from "@/lib/mail/reservation";
import { ADDRESS_REFUSED } from "@/lib/mail/refus";
import { departNewsletter } from "@/lib/marketing/heures-envoi";
import { MAX_MARKETING_PER_DAY } from "@/lib/marketing/rules";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { activeMailConfig } from "@/lib/services/core/mail";

/** Au-delà, un e-mail en échec n'est plus renvoyé (même règle que « Derniers e-mails »). */
export const RESEND_DAYS = 7;
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
export class ResendError extends DomainError {}
export interface Delivery {
  pending: number;
  failed: number;
  /** En échec, mais pas par la faute de l'adresse : un nouvel envoi peut réussir. */
  resendable: number;
}
export const NO_DELIVERY: Delivery = { pending: 0, failed: 0, resendable: 0 };

const cr = schema.campaignRecipients,
  o = schema.emailOutbox,
  mc = schema.marketingCampaigns;

/**
 * La campagne et sa file sont écrites dans la même transaction, donc à la même heure exacte : c'est ce qui les relie. Une fois
 * la file purgée (règle de conservation), il ne reste que zéro.
 */
const sameSend = (organizationId: string) =>
  and(
    eq(o.organizationId, organizationId),
    eq(o.kind, "campagne"),
    eq(o.createdAt, cr.createdAt),
    sql`${o.toEmail} = lower(${cr.email})`,
  );
const canGoAgain = (now: Date) =>
  and(
    eq(o.status, "echec"),
    isNull(o.sentAt),
    gt(o.createdAt, new Date(now.getTime() - RESEND_DAYS * 86_400_000)),
    sql`${o.lastError} is distinct from ${ADDRESS_REFUSED}`,
  );

/** Une adresse refusée n'est plus écrite pendant ce temps-là, puis essayée de nouveau. */
const REFUSED_REST_DAYS = 90;

/**
 * Adresses que Gmail a refusées pour de bon : chaque newsletter les reprenait, au détriment de la limite du jour et de la
 * réputation de la boîte (C07-238). Un e-mail passé depuis rouvre l'envoi, une adresse corrigée aussi.
 */
export async function adressesRefusees(organizationId: string, dbx: DB, now: Date = new Date()): Promise<Set<string>> {
  const rows = await dbx
    .select({ to: sql<string>`lower(${o.toEmail})` })
    .from(o)
    .where(and(eq(o.organizationId, organizationId), inArray(o.status, ["echec", "envoye"])))
    .groupBy(sql`lower(${o.toEmail})`)
    .having(
      and(
        sql`max(${o.createdAt}) filter (where ${o.status} = 'echec' and ${o.lastError} = ${ADDRESS_REFUSED}) > ${new Date(now.getTime() - REFUSED_REST_DAYS * 86_400_000)}`,
        sql`max(${o.createdAt}) filter (where ${o.status} = 'echec' and ${o.lastError} = ${ADDRESS_REFUSED}) >= coalesce(max(${o.createdAt}) filter (where ${o.status} = 'envoye'), '-infinity'::timestamptz)`,
      ),
    );
  return new Set(rows.map((r) => r.to));
}

/** Où en est l'envoi : e-mails encore en file, e-mails refusés, et ceux qui peuvent repartir. */
export async function campaignDeliveries(ids: string[], organizationId: string, dbx: DB, now: Date = new Date()) {
  if (!ids.length) return new Map<string, Delivery>();
  const rows = await dbx
    .select({
      id: cr.campaignId,
      pending: sql<number>`count(*) filter (where ${o.status} = 'en_attente')::int`,
      failed: sql<number>`count(*) filter (where ${o.status} = 'echec')::int`,
      resendable: sql<number>`count(*) filter (where ${canGoAgain(now)})::int`,
    })
    .from(cr)
    .innerJoin(o, sameSend(organizationId))
    .where(and(eq(cr.organizationId, organizationId), inArray(cr.campaignId, ids)))
    .groupBy(cr.campaignId);
  return new Map<string, Delivery>(rows.map(({ id, ...d }) => [id, d]));
}

/**
 * Newsletters d'un restaurant dont des e-mails ne sont pas partis et le peuvent encore, la plus récente d'abord. `blocked` : la
 * boîte Gmail ne répond plus, donc même ceux en file ne partent pas tant qu'elle n'est pas reliée (C04-279).
 */
export async function unsentCampaigns(
  ctx: AccessContext,
  establishmentId: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "marketing.view");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const sent = await dbx
    .select({ id: mc.id, title: mc.title })
    .from(mc)
    .where(
      and(
        eq(mc.organizationId, ctx.organizationId),
        eq(mc.establishmentId, est.id),
        eq(mc.status, "envoyee"),
        gt(mc.sentAt, new Date(now.getTime() - RESEND_DAYS * 86_400_000)),
      ),
    )
    .orderBy(desc(mc.sentAt));
  const state = await campaignDeliveries(
    sent.map((c) => c.id),
    ctx.organizationId,
    dbx,
    now,
  );
  const stuck = [...state.values()].some((d) => d.pending > 0 || d.resendable > 0);
  const blocked = stuck && !(await activeMailConfig(ctx.organizationId, dbx));
  return sent
    .map((c) => {
      const d = state.get(c.id) ?? NO_DELIVERY;
      return { ...c, unsent: d.resendable + (blocked ? d.pending : 0), blocked };
    })
    .filter((c) => c.unsent > 0);
}

/**
 * E-mails de la boîte du restaurant partis depuis 24 h, ou en file : ce que Gmail comptera. Une seule règle pour l'envoi et le
 * renvoi : l'envoi regardait la date de création et oubliait une newsletter plus ancienne tout juste renvoyée (C04-423).
 */
export async function envoisDuJour(tx: Pick<DB, "select">, organizationId: string, now: Date): Promise<number> {
  const dayAgo = new Date(now.getTime() - 86_400_000).toISOString();
  const [r] = await tx
    .select({
      n: sql<number>`count(*) filter (where ${o.status} = 'en_attente' or ${o.sentAt} > ${dayAgo}::timestamptz)::int`,
    })
    .from(o)
    .where(and(eq(o.organizationId, organizationId), isNull(o.via)));
  return r?.n ?? 0;
}

/** La campagne est à cette organisation, dans un restaurant de cette personne. */
async function campagneDe(ctx: AccessContext, id: string, dbx: DB) {
  const gone = () => new ResendError("Campagne introuvable.", { code: "introuvable" });
  if (!isUuid(id)) throw gone();
  const [c] = await dbx
    .select({ establishmentId: mc.establishmentId })
    .from(mc)
    .where(and(eq(mc.id, id), eq(mc.organizationId, ctx.organizationId)));
  if (!c) throw gone();
  await requireEstablishment(ctx, c.establishmentId, dbx).catch(() => {
    throw gone();
  });
}

/**
 * Remet en file les e-mails d'une newsletter qui ne sont pas partis. Un client désabonné entre-temps est retiré de la file
 * juste avant l'envoi (dropRefusedCampaigns).
 */
export async function resendCampaign(
  ctx: AccessContext,
  id: string,
  dbx: DB = defaultDb,
  now: Date = new Date(),
): Promise<{ requeued: number; left: number }> {
  assertPermission(ctx, "marketing.manage");
  await campagneDe(ctx, id, dbx);
  if (!(await activeMailConfig(ctx.organizationId, dbx)))
    throw new ResendError("Boîte d'envoi non configurée (Réglages › Connexions) : aucun e-mail ne peut partir.");
  return dbx.transaction(async (tx) => {
    // Même verrou que l'envoi d'une campagne : la limite du jour compte les deux.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`campagne-envoi:${ctx.organizationId}`}))`);
    const tous = await tx
      .select({ id: o.id })
      .from(cr)
      .innerJoin(o, sameSend(ctx.organizationId))
      .where(and(eq(cr.organizationId, ctx.organizationId), eq(cr.campaignId, id), canGoAgain(now)))
      .orderBy(o.id);
    if (!tous.length) throw new ResendError("Plus aucun e-mail de cette campagne à renvoyer.");
    const today = await envoisDuJour(tx, ctx.organizationId, now);
    // Ce que la journée permet, le reste demain : tout refuser bloquait une grande liste jusqu'à la fin des 7 jours (C04-441).
    const rows = tous.slice(0, Math.max(0, MAX_MARKETING_PER_DAY - today));
    if (!rows.length)
      throw new ResendError(
        `Limite d'envoi de Gmail : ${pluriel(today, "e-mail déjà parti ou en attente", "e-mails déjà partis ou en attente")} en 24 h, ${tous.length} à renvoyer. Réessayez demain.`,
      );
    await tx
      .update(o)
      .set({ status: "en_attente", attempts: 0, nextAttemptAt: departNewsletter(now) ?? now, lastError: null })
      .where(
        and(
          eq(o.organizationId, ctx.organizationId),
          inArray(
            o.id,
            rows.map((r) => r.id),
          ),
        ),
      );
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "campaign.resend",
      entityType: "campaign",
      entityId: id,
      after: { count: rows.length },
    });
    return { requeued: rows.length, left: tous.length - rows.length };
  });
}

/**
 * Pris par un envoi en cours : son prochain essai est repoussé d'une heure, à la milliseconde, et la passe dure moins de
 * 30 minutes (5 de marge pour le dernier e-mail). Le départ de 9 h, lui, tombe sur une minute ronde.
 */
const enTrainDePartir = (now: Date) =>
  and(
    gt(o.nextAttemptAt, new Date(now.getTime() + (CLAIM_MIN - PASSE_MIN - 5) * 60_000)),
    lte(o.nextAttemptAt, new Date(now.getTime() + CLAIM_MIN * 60_000)),
    sql`date_trunc('minute', ${o.nextAttemptAt}) <> ${o.nextAttemptAt}`,
  );

/**
 * Arrête une newsletter encore en file (C04-428) : validée à 23 h avec une erreur, elle partait à 9 h sans que rien ne puisse la
 * retenir. Si personne ne l'a reçue, elle redevient un brouillon ; sinon seuls les clients restants sont retirés. Un e-mail
 * qu'un envoi en cours a déjà pris n'est pas touché : son client garde un lien de désabonnement qui marche.
 */
export async function stopCampaign(
  ctx: AccessContext,
  id: string,
  dbx: DB = defaultDb,
  now: Date = new Date(),
): Promise<{ stopped: number; draft: boolean; leaving: number }> {
  assertPermission(ctx, "marketing.manage");
  await campagneDe(ctx, id, dbx);
  return dbx.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`campagne-envoi:${ctx.organizationId}`}))`);
    // Verrou sur la file : l'envoi saute les e-mails verrouillés, il ne peut pas en prendre un qu'on retire.
    const rows = await tx
      .select({ mail: o.id, to: cr.id, leaving: sql<boolean>`coalesce(${enTrainDePartir(now)}, false)` })
      .from(cr)
      .innerJoin(o, sameSend(ctx.organizationId))
      .where(and(eq(cr.organizationId, ctx.organizationId), eq(cr.campaignId, id), eq(o.status, "en_attente")))
      .for("update", { of: o });
    const free = rows.filter((r) => !r.leaving);
    const leaving = rows.length - free.length;
    if (!free.length)
      throw new ResendError(
        leaving
          ? "Les derniers e-mails partent en ce moment : ils ne peuvent plus être arrêtés."
          : "Cette newsletter est déjà partie : il n'y a plus rien à arrêter.",
      );
    await tx.delete(o).where(
      and(
        eq(o.organizationId, ctx.organizationId),
        inArray(
          o.id,
          free.map((r) => r.mail),
        ),
      ),
    );
    await tx.delete(cr).where(
      and(
        eq(cr.organizationId, ctx.organizationId),
        inArray(
          cr.id,
          free.map((r) => r.to),
        ),
      ),
    );
    const left = await tx.$count(cr, and(eq(cr.organizationId, ctx.organizationId), eq(cr.campaignId, id)));
    const draft = left === 0;
    await tx
      .update(mc)
      .set({ recipientsCount: left, updatedAt: new Date(), ...(draft ? { status: "brouillon", sentAt: null } : {}) })
      .where(and(eq(mc.id, id), eq(mc.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "campaign.stop",
      entityType: "campaign",
      entityId: id,
      after: { count: free.length },
    });
    return { stopped: free.length, draft, leaving };
  });
}
