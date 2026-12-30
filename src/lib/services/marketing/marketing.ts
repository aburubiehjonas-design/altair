/**
 * Marketing, étape 1 : campagnes e-mail aux clients qui ont donné leur accord (RGPD), segmentées sur l'historique
 * des réservations, avec désabonnement en un clic et suivi des réservations qui suivent l'envoi.
 * Aucun envoi pour l'organisation de démonstration ; aucun envoi sans boîte Gmail configurée.
 */
import { randomBytes } from "node:crypto";
import { and, desc, eq, inArray, isNull, lt, ne, or, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext, canReadResult, hasPermission } from "@/lib/auth/permissions";
import {
  INACTIVE_DAYS,
  MAX_MARKETING_PER_DAY,
  MAX_PER_CAMPAIGN,
  MAX_SMS_LENGTH,
  REPEAT_DAYS,
  RESULT_DAYS,
  SEGMENTS,
  campaignLinks,
  campaignText,
  inSegment,
  isSegment,
  mergeContacts,
  marqueurInconnu,
  personalize,
  suiteDe,
  suiteSegment,
} from "@/lib/marketing/rules";
import { departNewsletter } from "@/lib/marketing/heures-envoi";
import { Money, type Figure } from "@/lib/finance";
import { eurFigure, missingFigure } from "@/lib/reports/closing";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import { activeMailConfig, enqueueMail } from "@/lib/services/core/mail";
import { hashToken } from "@/lib/services/core/auth";
import { writeAudit } from "@/lib/services/core/audit";
import { dejaSaisi } from "@/lib/services/core/double-geste";
import { CHANGE_AVANT_ENVOI, CHANGE_AVANT_SAISIE, versionCampagne } from "@/lib/marketing/version-vue";
import { requireEstablishment, resolveEstablishmentScope } from "@/lib/services/core/scope";
import { tagSegment } from "@/lib/customers/tags";
import { loyaltyStatesFor } from "@/lib/services/marketing/loyalty";
import { closingSoon } from "@/lib/services/marketing/post-facts";
import { liveBookingText } from "@/lib/services/reservations/booking-channels";
import { notRefusedElsewhere } from "@/lib/services/reservations/customers-effacement";
import {
  NO_DELIVERY,
  adressesRefusees,
  campaignDeliveries,
  envoisDuJour,
} from "@/lib/services/marketing/newsletter-renvoi";
import { awaitedForGroup } from "@/lib/services/marketing/lead-clients";
import { STAMP_LABEL, STAMP_VISIT_HOURS, stampVisits, visitNotStamped } from "@/lib/services/reservations/visits";
import { pluriel } from "@/lib/format/pluriel";
import { logged } from "@/lib/fallback";
import { DomainError } from "@/lib/errors";
import { parisDate } from "@/lib/team/clock";

export class CampaignError extends DomainError {}
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

/** « {nom} », « [date] » partaient tels quels à tous les clients : refusés dès l'écriture, et avant l'envoi d'un ancien brouillon (C04-490). */
const inconnu = (m: string) => `« ${m} » ne sera pas remplacé. Écrivez {prénom} ou {restaurant}, ou votre texte.`;
const sansMarqueurInconnu = (v: string | null, c: z.RefinementCtx) => {
  const m = marqueurInconnu(v);
  if (m) c.addIssue({ code: "custom", message: inconnu(m) });
};

export const campaignSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  title: z.string().trim().min(2, "Nom de la campagne obligatoire").max(120),
  segment: z.string().trim().refine(isSegment, "Choisissez les destinataires"),
  subject: z.string().trim().min(3, "Objet obligatoire").max(150).superRefine(sansMarqueurInconnu),
  body: z
    .string()
    .trim()
    .min(10, "Message trop court")
    .max(5000, "Message trop long (5 000 caractères au plus)")
    .superRefine(sansMarqueurInconnu),
  smsText: z
    .string()
    .trim()
    .max(MAX_SMS_LENGTH, `Version SMS : ${MAX_SMS_LENGTH} caractères au plus`)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null))
    .superRefine(sansMarqueurInconnu),
});
export type CampaignInput = z.input<typeof campaignSchema>;

/** Clients d'accord de l'établissement, avec leur historique de visites (réservations honorées et tampons dans cet établissement). */
async function audience(
  ctx: AccessContext,
  establishmentId: string,
  segment: string,
  today: string,
  dbx: DB,
  channel: "email" | "sms" = "email",
  /** Seulement les adresses refusées par Gmail, écartées de l'envoi : pour les compter à l'écran. */
  refused = false,
) {
  const c = schema.customers,
    r = schema.reservations;
  const st = dbx
    .select({
      customerId: r.customerId,
      visits: sql<number>`count(*) filter (where ${r.status} in ('arrivee','terminee') and ${visitNotStamped})::int`.as(
        "visits",
      ),
      firstVisit: sql<string | null>`min(${r.day}) filter (where ${r.status} in ('arrivee','terminee'))`.as(
        "first_visit",
      ),
      lastVisit: sql<string | null>`max(${r.day}) filter (where ${r.status} in ('arrivee','terminee'))`.as(
        "last_visit",
      ),
      upcoming:
        sql<boolean>`bool_or((${r.status} = 'en_attente' and ${r.day} >= ${today}::date) or (${r.status} = 'confirmee' and ${r.day} >= ${today}::date - ${INACTIVE_DAYS}::int))`.as(
          "upcoming",
        ),
    })
    .from(r)
    .where(
      and(
        eq(r.organizationId, ctx.organizationId),
        eq(r.establishmentId, establishmentId),
        sql`${r.customerId} is not null`,
      ),
    )
    .groupBy(r.customerId)
    .as("st");
  // Carte tamponnée sans réservation : c'est une visite aussi (C04-071).
  const sp = stampVisits(dbx, ctx.organizationId, [establishmentId]);
  const lc = schema.loyaltyCards;
  // Client d'ici : une réservation ou une carte de fidélité dans cet établissement. Une fiche sans rien nulle part (saisie à
  // la main) n'est visible que d'une personne qui a accès à tous les établissements.
  const cardHere = sql`exists (select 1 from ${lc} where ${lc.customerId} = ${c.id} and ${lc.establishmentId} = ${establishmentId})`;
  const here = sql`(${st.customerId} is not null or ${cardHere})`;
  const anywhere = sql`(exists (select 1 from ${r} where ${r.customerId} = ${c.id}) or exists (select 1 from ${lc} where ${lc.customerId} = ${c.id}))`;
  const reach =
    channel === "email"
      ? and(eq(c.consentEmail, true), sql`coalesce(${c.email}, '') <> ''`)
      : // Un fixe français (01 à 05, 08, 09) ou un numéro incomplet ne reçoit pas de SMS : l'envoi serait payé pour rien.
        and(eq(c.consentSms, true), sql`${c.phone} ~ '^[+](33[67][0-9]{8}|(?!33)[1-9][0-9]{7,14})$'`);
  const rows = await dbx
    .select({
      id: c.id,
      email: c.email,
      phone: c.phone,
      firstName: c.firstName,
      tracking: c.consentEmailTracking,
      vip: c.vip,
      tags: c.tags,
      birthday: c.birthday,
      visits: sql<number>`coalesce(${st.visits}, 0) + coalesce(${sp.n}, 0)`,
      firstVisit: sql<string | null>`least(${st.firstVisit}, ${sp.first})`,
      lastVisit: sql<string | null>`greatest(${st.lastVisit}, ${sp.last})`,
      upcoming: sql<boolean>`coalesce(${st.upcoming}, false)`,
    })
    .from(c)
    .leftJoin(st, eq(st.customerId, c.id))
    .leftJoin(sp, eq(sp.customerId, c.id))
    .where(
      and(
        eq(c.organizationId, ctx.organizationId),
        reach,
        notRefusedElsewhere(channel === "email" ? "email" : "sms"),
        isNull(c.anonymizedAt),
        ctx.establishmentIds === null ? sql`(${here} or not ${anywhere})` : here,
      ),
    )
    // Même adresse sur deux fiches : la plus ancienne qui porte un prénom sert au message, jamais l'ordre de la base.
    .orderBy(sql`(coalesce(${c.firstName}, '') = '')`, c.createdAt, c.id);
  // Fidélité : seulement si l'établissement a un programme actif ; un client sans visite part de zéro.
  const loyalty = await loyaltyStatesFor(ctx.organizationId, establishmentId, today, dbx);
  const loyaltyOf = (id: string) =>
    loyalty ? (loyalty.states.get(id) ?? { available: 0, toNext: loyalty.program.visitsPerReward }) : null;
  const awaited = await awaitedForGroup(ctx.organizationId, establishmentId, today, dbx);
  // Un SMS part d'un autre outil : ALTAIR ne sait pas qui l'a reçu, seul l'e-mail est limité.
  const solicited = channel === "email" ? await alreadySolicited(ctx, establishmentId, today, dbx) : null;
  const refusees = channel === "email" ? await adressesRefusees(ctx.organizationId, dbx) : null;
  return mergeContacts(
    rows.flatMap((x) => {
      const email = (x.email ?? "").toLowerCase();
      if (refusees && refusees.has(email) !== refused) return [];
      return [
        {
          ...x,
          upcoming: x.upcoming || awaited(x),
          email,
          loyalty: loyaltyOf(x.id),
          solicited: solicited?.get(email) ?? [],
        },
      ];
    }),
    (x) => (channel === "email" ? x.email : x.phone!),
  ).filter((x) => inSegment(segment, x, today));
}

/** Titre de départ d'une suite. */
const sansSuite = (c: { title: string; segment: string }) =>
  suiteDe(c.segment) ? c.title.replace(/ \(suite\)$/, "") : c.title;

type Campagne = Pick<typeof schema.marketingCampaigns.$inferSelect, "id" | "establishmentId" | "segment">;

/** Clients et adresses qui ont déjà reçu cette newsletter ou l'une de ses suites (C04-435). */
async function dejaRecue(ctx: AccessContext, c: Campagne, dbx: Pick<DB, "select">) {
  const cr = schema.campaignRecipients,
    mc = schema.marketingCampaigns;
  const racine = suiteDe(c.segment)?.racine ?? c.id;
  const rows = await dbx
    .select({ email: sql<string>`lower(${cr.email})`, customerId: cr.customerId })
    .from(cr)
    .innerJoin(mc, eq(mc.id, cr.campaignId))
    .where(
      and(
        eq(cr.organizationId, ctx.organizationId),
        eq(mc.organizationId, ctx.organizationId),
        or(eq(mc.id, racine), sql`starts_with(${mc.segment}, ${suiteSegment(racine, "")})`),
      ),
    );
  const vus = new Set(rows.flatMap((r) => [r.email, r.customerId]));
  return (x: { id: string; email: string }) => vus.has(x.email) || vus.has(x.id);
}

/**
 * Partie à une partie du groupe seulement : arrêtée en route, ou suivie d'une suite. Sinon un client ajouté le lendemain
 * faisait dire à chaque newsletter récente qu'il ne l'avait pas reçue (C04-440).
 */
async function inachevee(ctx: AccessContext, c: Campagne, dbx: DB) {
  if (suiteDe(c.segment)) return true;
  const mc = schema.marketingCampaigns,
    al = schema.auditLog;
  const [suites, arrets] = await Promise.all([
    dbx.$count(
      mc,
      and(eq(mc.organizationId, ctx.organizationId), sql`starts_with(${mc.segment}, ${suiteSegment(c.id, "")})`),
    ),
    dbx.$count(
      al,
      and(
        eq(al.organizationId, ctx.organizationId),
        eq(al.entityType, "campaign"),
        eq(al.entityId, c.id),
        eq(al.action, "campaign.stop"),
      ),
    ),
  ]);
  return suites + arrets > 0;
}

/** Clients à qui cette newsletter peut encore être écrite : son segment, moins ceux qui l'ont déjà reçue. */
async function destinataires(
  ctx: AccessContext,
  c: Campagne,
  today: string,
  dbx: DB,
  channel: "email" | "sms" = "email",
  refused = false,
) {
  const base = suiteDe(c.segment)?.base ?? c.segment;
  const [list, recue] = await Promise.all([
    audience(ctx, c.establishmentId, base, today, dbx, channel, refused),
    dejaRecue(ctx, c, dbx),
  ]);
  return list.filter((x) => !recue(x));
}

/** Adresses déjà écrites pour un motif (anniversaire, relance…) dans la fenêtre de ce motif, avec les segments concernés. */
async function alreadySolicited(ctx: AccessContext, establishmentId: string, today: string, dbx: DB) {
  const cr = schema.campaignRecipients,
    mc = schema.marketingCampaigns;
  // La suite d'une newsletter garde son motif : « suite:<id>: » fait 43 caractères.
  const motif = sql<string>`case when starts_with(${mc.segment}, 'suite:') then substr(${mc.segment}, 44) else ${mc.segment} end`;
  const rows = await dbx
    .selectDistinct({ email: sql<string>`lower(${cr.email})`, segment: motif })
    .from(cr)
    .innerJoin(mc, eq(mc.id, cr.campaignId))
    .where(
      and(
        eq(cr.organizationId, ctx.organizationId),
        eq(mc.establishmentId, establishmentId),
        eq(mc.status, "envoyee"),
        or(
          ...Object.entries(REPEAT_DAYS).map(([segment, days]) =>
            and(
              sql`${motif} = ${segment}`,
              sql`(${mc.sentAt} at time zone 'Europe/Paris')::date > ${today}::date - ${days}::int`,
            ),
          ),
        ),
      ),
    );
  const out = new Map<string, string[]>();
  for (const x of rows) out.set(x.email, [...(out.get(x.email) ?? []), x.segment]);
  return out;
}

/** Nombre de destinataires par segment (pour choisir avant d'écrire). */
export async function segmentCounts(ctx: AccessContext, establishmentId: string, today: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const all = await audience(ctx, establishmentId, "accord", today, dbx);
  const counts: Record<string, number> = Object.fromEntries(
    SEGMENTS.map((s) => [s.code, all.filter((x) => inSegment(s.code, x, today)).length]),
  );
  // Étiquettes portées par au moins un client d'accord : un segment chacune (les plus fréquentes d'abord).
  const tags = new Map<string, number>();
  for (const x of all) for (const t of x.tags) tags.set(t, (tags.get(t) ?? 0) + 1);
  for (const [t, n] of [...tags.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])))
    counts[tagSegment(t)] = n;
  return counts;
}

async function load(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new CampaignError("Campagne introuvable.", { code: "introuvable" });
  const [row] = await dbx
    .select()
    .from(schema.marketingCampaigns)
    .where(and(eq(schema.marketingCampaigns.id, id), eq(schema.marketingCampaigns.organizationId, ctx.organizationId)));
  if (!row) throw new CampaignError("Campagne introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, row.establishmentId, dbx).catch(() => {
    throw new CampaignError("Campagne introuvable.", { code: "introuvable" });
  });
  return row;
}

export async function createCampaign(ctx: AccessContext, input: CampaignInput, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.manage");
  const v = campaignSchema.parse(input);
  await requireEstablishment(ctx, v.establishmentId, dbx);
  const saisie = { organizationId: ctx.organizationId, ...v, createdBy: ctx.userId };
  return dbx.transaction(async (tx) => {
    // Seulement un brouillon : une campagne déjà partie n'est jamais rendue à la place de la nouvelle.
    const deja = await dejaSaisi(tx, schema.marketingCampaigns, `campagne:${v.establishmentId}`, {
      ...saisie,
      status: "brouillon",
    });
    if (deja) return deja;
    const [row] = await tx.insert(schema.marketingCampaigns).values(saisie).returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "campaign.create",
      entityType: "campaign",
      entityId: row!.id,
      after: { title: v.title, segment: v.segment },
    });
    return row!;
  });
}

/** Rien n'a bougé depuis la lecture `lu` (à la milliseconde : la précision des dates JavaScript). */
const inchangee = (lu: Date) => sql`date_trunc('milliseconds', ${schema.marketingCampaigns.updatedAt}) = ${lu}`;

export async function updateCampaign(
  ctx: AccessContext,
  id: string,
  input: CampaignInput,
  dbx: DB = defaultDb,
  vue?: string,
) {
  assertPermission(ctx, "marketing.manage");
  const c = await load(ctx, id, dbx);
  if (c.status !== "brouillon")
    throw new CampaignError("Campagne déjà envoyée : dupliquez-la pour en préparer une nouvelle.");
  const v = campaignSchema.parse(input);
  if (v.establishmentId !== c.establishmentId) await requireEstablishment(ctx, v.establishmentId, dbx);
  if (vue && vue !== versionCampagne(c)) {
    // Même enregistrement renvoyé après une coupure de réseau : déjà fait.
    if (versionCampagne(v) === versionCampagne(c)) return;
    throw new CampaignError(CHANGE_AVANT_SAISIE);
  }
  await dbx.transaction(async (tx) => {
    const [done] = await tx
      .update(schema.marketingCampaigns)
      .set({ ...v, updatedAt: new Date() })
      .where(
        and(
          eq(schema.marketingCampaigns.id, id),
          eq(schema.marketingCampaigns.status, "brouillon"),
          vue ? inchangee(c.updatedAt) : undefined,
        ),
      )
      .returning({ id: schema.marketingCampaigns.id });
    if (!done && vue && (await load(ctx, id, tx)).status === "brouillon") throw new CampaignError(CHANGE_AVANT_SAISIE);
    if (!done) throw new CampaignError("Campagne déjà envoyée : dupliquez-la pour en préparer une nouvelle.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "campaign.update",
      entityType: "campaign",
      entityId: id,
      before: { title: c.title, segment: c.segment },
      after: { title: v.title, segment: v.segment },
    });
  });
}

export async function duplicateCampaign(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.manage");
  const c = await load(ctx, id, dbx);
  return createCampaign(
    ctx,
    {
      establishmentId: c.establishmentId,
      // Copie d'une suite : une nouvelle newsletter, pour tout le groupe de départ (C04-439).
      title: `${sansSuite(c).slice(0, 112)} (copie)`,
      segment: suiteDe(c.segment)?.base ?? c.segment,
      subject: c.subject,
      body: c.body,
      smsText: c.smsText,
    },
    dbx,
  );
}

/**
 * Prépare la suite d'une newsletter envoyée : même texte, pour les clients du même groupe qui ne l'ont pas reçue. Déjà
 * préparée : le même brouillon. Sans la version SMS : son export a déjà donné tous les numéros.
 */
export async function suiteCampaign(ctx: AccessContext, id: string, today: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.manage");
  const c = await load(ctx, id, dbx);
  if (c.status !== "envoyee") throw new CampaignError("Cette newsletter n'est pas encore envoyée.");
  if (!(await destinataires(ctx, c, today, dbx)).length)
    throw new CampaignError("Tous les clients de ce groupe ont déjà reçu cette newsletter.");
  const s = suiteDe(c.segment);
  const segment = suiteSegment(s?.racine ?? c.id, s?.base ?? c.segment);
  const mc = schema.marketingCampaigns;
  const [prete] = await dbx
    .select()
    .from(mc)
    .where(
      and(
        eq(mc.organizationId, ctx.organizationId),
        eq(mc.establishmentId, c.establishmentId),
        eq(mc.segment, segment),
        eq(mc.status, "brouillon"),
      ),
    )
    .limit(1);
  if (prete) return prete;
  const title = `${sansSuite(c).slice(0, 112)} (suite)`;
  return createCampaign(
    ctx,
    { establishmentId: c.establishmentId, title, segment, subject: c.subject, body: c.body },
    dbx,
  );
}

export async function deleteCampaign(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.manage");
  const c = await load(ctx, id, dbx);
  if (c.status !== "brouillon") throw new CampaignError("Une campagne envoyée reste dans l'historique.");
  await dbx.transaction(async (tx) => {
    // Envoyée entre-temps par quelqu'un d'autre (C12-018) : elle garde ses destinataires et ses résultats.
    const [supprimee] = await tx
      .delete(schema.marketingCampaigns)
      .where(and(eq(schema.marketingCampaigns.id, id), eq(schema.marketingCampaigns.status, "brouillon")))
      .returning({ id: schema.marketingCampaigns.id });
    if (!supprimee) throw new CampaignError("Une campagne envoyée reste dans l'historique.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "campaign.delete",
      entityType: "campaign",
      entityId: id,
      before: { title: c.title },
    });
  });
}

export interface Results {
  unsubscribed: number;
  /** Destinataires d'accord pour la mesure (pixel + liens suivis). */
  measured: number;
  opened: number;
  clicked: number;
  /** Réservations prises après un clic dans l'e-mail. */
  bookedAfterClick: number;
  bookings: number;
  covers: number;
  honored: number;
  honoredCovers: number;
  /** Destinataires revenus sans réserver, carte de fidélité tamponnée ; null sans programme de fidélité (C04-339). */
  walkIns: number | null;
  /** Demandes de groupe des destinataires ; null sans le droit de les voir. */
  groupRequests: number | null;
}

/** Résultats : désabonnements et réservations (hors annulées) des destinataires dans les 30 jours suivant l'envoi (corrélation, pas preuve). */
async function results(ctx: AccessContext, ids: string[], dbx: DB) {
  if (!ids.length) return new Map<string, Results>();
  const cr = schema.campaignRecipients,
    r = schema.reservations,
    mc = schema.marketingCampaigns,
    le = schema.loyaltyEvents,
    lp = schema.loyaltyPrograms,
    ld = schema.leads;
  /** Dans les 30 jours après l'envoi. */
  const after = (at: AnyPgColumn) =>
    and(sql`${at} >= ${mc.sentAt}`, sql`${at} < ${mc.sentAt} + make_interval(days => ${RESULT_DAYS})`);
  const [unsub, bookings, viaMail, stamped, programs, groups] = await Promise.all([
    dbx
      .select({
        id: cr.campaignId,
        n: sql<number>`count(*) filter (where ${cr.unsubscribedAt} is not null)::int`,
        measured: sql<number>`count(*) filter (where ${cr.trackTokenHash} is not null)::int`,
        opened: sql<number>`count(*) filter (where ${cr.openedAt} is not null)::int`,
        clicked: sql<number>`count(*) filter (where ${cr.clickedAt} is not null)::int`,
      })
      .from(cr)
      .where(inArray(cr.campaignId, ids))
      .groupBy(cr.campaignId),
    dbx
      .select({
        id: cr.campaignId,
        n: sql<number>`count(${r.id})::int`,
        covers: sql<number>`coalesce(sum(${r.covers}), 0)::int`,
        honored: sql<number>`count(${r.id}) filter (where ${r.status} in ('arrivee','terminee'))::int`,
        honoredCovers: sql<number>`coalesce(sum(${r.covers}) filter (where ${r.status} in ('arrivee','terminee')), 0)::int`,
      })
      .from(cr)
      .innerJoin(mc, eq(mc.id, cr.campaignId))
      .innerJoin(
        r,
        and(
          eq(r.customerId, cr.customerId),
          eq(r.establishmentId, mc.establishmentId),
          sql`${r.createdAt} >= ${mc.sentAt}`,
          sql`${r.createdAt} < ${mc.sentAt} + make_interval(days => ${RESULT_DAYS})`,
          ne(r.status, "annulee"),
        ),
      )
      .where(inArray(cr.campaignId, ids))
      .groupBy(cr.campaignId),
    // Réservations « grâce au mail » : prises par un destinataire après avoir cliqué un lien de l'e-mail (fenêtre de 30 jours).
    dbx
      .select({ id: cr.campaignId, n: sql<number>`count(distinct ${r.id})::int` })
      .from(cr)
      .innerJoin(mc, eq(mc.id, cr.campaignId))
      .innerJoin(
        r,
        and(
          eq(r.customerId, cr.customerId),
          eq(r.establishmentId, mc.establishmentId),
          sql`${r.createdAt} >= ${cr.clickedAt}`,
          sql`${r.createdAt} < ${mc.sentAt} + make_interval(days => ${RESULT_DAYS})`,
          ne(r.status, "annulee"),
        ),
      )
      .where(and(inArray(cr.campaignId, ids), sql`${cr.clickedAt} is not null`))
      .groupBy(cr.campaignId),
    // Venus sans réserver : une carte tamponnée pendant une réservation est déjà comptée avec elle.
    dbx
      .select({ id: cr.campaignId, n: sql<number>`count(distinct ${cr.customerId})::int` })
      .from(cr)
      .innerJoin(mc, eq(mc.id, cr.campaignId))
      .innerJoin(
        le,
        and(
          eq(le.customerId, cr.customerId),
          eq(le.establishmentId, mc.establishmentId),
          eq(le.kind, "ajustement"),
          eq(le.label, STAMP_LABEL),
          after(le.createdAt),
          sql`not exists (select 1 from ${r} where ${r.customerId} = ${le.customerId} and ${r.establishmentId} = ${le.establishmentId}
            and ${r.status} <> 'annulee' and ${le.createdAt} >= ${r.startsAt} - make_interval(hours => ${STAMP_VISIT_HOURS})
            and ${le.createdAt} <= ${r.endsAt} + make_interval(hours => ${STAMP_VISIT_HOURS}))`,
        ),
      )
      .where(inArray(cr.campaignId, ids))
      .groupBy(cr.campaignId),
    dbx
      .select({ id: mc.id })
      .from(mc)
      .innerJoin(lp, eq(lp.establishmentId, mc.establishmentId))
      .where(inArray(mc.id, ids)),
    // Une demande de groupe n'est liée à aucune fiche : retrouvée par l'adresse à laquelle la newsletter est partie.
    hasPermission(ctx, "quotes.view")
      ? // Partir des demandes, et chercher l'une ou l'autre correspondance à part : « l'une OU l'autre » dans la jointure
        // comparait chaque destinataire à chaque demande (1,5 s pour 36 000 destinataires, vitesse, tour 93).
        dbx
          .select({ id: mc.id, n: sql<number>`count(*)::int` })
          .from(mc)
          .innerJoin(
            ld,
            and(
              eq(ld.organizationId, mc.organizationId),
              eq(ld.establishmentId, mc.establishmentId),
              after(ld.createdAt),
            ),
          )
          .where(
            and(
              inArray(mc.id, ids),
              or(
                sql`(${mc.id}, ${ld.customerId}) in ${dbx
                  .select({ c: cr.campaignId, x: cr.customerId })
                  .from(cr)
                  .where(inArray(cr.campaignId, ids))}`,
                sql`(${mc.id}, lower(trim(${ld.email}))) in ${dbx
                  .select({ c: cr.campaignId, x: sql`lower(${cr.email})` })
                  .from(cr)
                  .where(and(inArray(cr.campaignId, ids), sql`${cr.email} <> ''`))}`,
              ),
            ),
          )
          .groupBy(mc.id)
      : null,
  ]);
  const m = new Map<string, Results>();
  for (const id of ids) {
    const u = unsub.find((x) => x.id === id);
    m.set(id, {
      unsubscribed: u?.n ?? 0,
      measured: u?.measured ?? 0,
      opened: u?.opened ?? 0,
      clicked: u?.clicked ?? 0,
      bookedAfterClick: viaMail.find((x) => x.id === id)?.n ?? 0,
      bookings: 0,
      covers: 0,
      honored: 0,
      honoredCovers: 0,
      walkIns: programs.some((p) => p.id === id) ? (stamped.find((x) => x.id === id)?.n ?? 0) : null,
      groupRequests: groups && (groups.find((x) => x.id === id)?.n ?? 0),
    });
  }
  for (const b of bookings)
    Object.assign(m.get(b.id)!, {
      bookings: b.n,
      covers: b.covers,
      honored: b.honored,
      honoredCovers: b.honoredCovers,
    });
  return m;
}

/** Newsletters par page : au-delà de 200, les plus anciennes, brouillons compris, n'étaient plus nulle part (C04-446). */
export const CAMPAIGNS_PER_PAGE = 24;

/** Newsletters, les plus récentes d'abord. `asked` : page demandée dans l'adresse, ramenée entre 1 et la dernière. */
export async function listCampaigns(ctx: AccessContext, selection: string | "all", asked = 1, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.view");
  const ids = await resolveEstablishmentScope(ctx, selection, dbx);
  if (!ids.length) return { rows: [], page: 1, pages: 1 };
  const mc = schema.marketingCampaigns;
  const mine = and(eq(mc.organizationId, ctx.organizationId), inArray(mc.establishmentId, ids));
  const [all] = await dbx
    .select({ n: sql<number>`count(*)::int` })
    .from(mc)
    .where(mine);
  const pages = Math.max(1, Math.ceil(all!.n / CAMPAIGNS_PER_PAGE));
  const page = Math.min(pages, Math.max(1, asked));
  const rows = await dbx
    .select({ c: mc, establishment: schema.establishments.name })
    .from(mc)
    .innerJoin(schema.establishments, eq(schema.establishments.id, mc.establishmentId))
    .where(mine)
    .orderBy(desc(mc.createdAt), desc(mc.id))
    .limit(CAMPAIGNS_PER_PAGE)
    .offset((page - 1) * CAMPAIGNS_PER_PAGE);
  const res = await results(
    ctx,
    rows.filter((r) => r.c.status === "envoyee").map((r) => r.c.id),
    dbx,
  );
  const sent = await campaignDeliveries([...res.keys()], ctx.organizationId, dbx);
  return {
    rows: rows.map((r) => ({
      ...r.c,
      establishment: r.establishment,
      results: res.get(r.c.id) ?? null,
      delivery: r.c.status === "envoyee" ? (sent.get(r.c.id) ?? NO_DELIVERY) : null,
    })),
    page,
    pages,
  };
}

export async function getCampaign(ctx: AccessContext, id: string, today: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.view");
  const c = await load(ctx, id, dbx);
  const [est] = await dbx
    .select({ name: schema.establishments.name })
    .from(schema.establishments)
    .where(eq(schema.establishments.id, c.establishmentId));
  const pending = c.status === "brouillon" ? (await destinataires(ctx, c, today, dbx)).length : null;
  const smsAudienceCount = c.smsText ? (await clientsSms(ctx, c, today, dbx)).length : null;
  // Au-delà, le message a vieilli : une suite ne se propose plus (C04-435).
  const recente = c.status === "envoyee" && !!c.sentAt && Date.now() - c.sentAt.getTime() < RESULT_DAYS * 86_400_000;
  // Brouillon gardé ou dupliqué : relu avec le lien « Réserver » du moment, celui qui partira (C04-345).
  const live = (text: string) => liveBookingText(text, ctx.organizationId, c.establishmentId, dbx);
  const body = c.status === "brouillon" ? await live(c.body) : { text: c.body, closed: false };
  const res = c.status === "envoyee" ? (await results(ctx, [c.id], dbx)).get(c.id)! : null;
  return {
    ...c,
    establishment: est?.name ?? "",
    audienceCount: pending,
    /** Brouillon : e-mails que Gmail laisse encore partir aujourd'hui pour une newsletter. */
    possibles:
      c.status === "brouillon"
        ? Math.max(
            0,
            Math.min(
              MAX_PER_CAMPAIGN,
              MAX_MARKETING_PER_DAY - (await envoisDuJour(dbx, ctx.organizationId, new Date())),
            ),
          )
        : null,
    /** Envoyée : clients du même groupe qui ne l'ont pas reçue. */
    restants:
      recente && hasPermission(ctx, "marketing.manage") && (await inachevee(ctx, c, dbx))
        ? (await destinataires(ctx, c, today, dbx)).length
        : 0,
    refusedCount: c.status === "brouillon" ? (await destinataires(ctx, c, today, dbx, "email", true)).length : null,
    /** Brouillon : fermeture proche, les clients liraient l'invitation pendant les congés (C04-301). */
    away: c.status === "brouillon" ? await closingSoon(ctx.organizationId, c.establishmentId, today, dbx) : null,
    /** Brouillon : le lien « Réserver » du message mène à une page fermée (C04-346). */
    bookingClosed: body.closed,
    smsAudienceCount,
    sms: c.smsText ? (await live(c.smsText)).text : null,
    /** Validée la nuit : heure du matin où elle part, tant qu'elle n'est pas passée. */
    heldUntil: heldUntil(c.sentAt),
    results: res,
    delivery:
      c.status === "envoyee"
        ? ((await campaignDeliveries([c.id], ctx.organizationId, dbx)).get(c.id) ?? NO_DELIVERY)
        : null,
    preview: campaignText(body.text, "Camille", {
      establishment: est?.name ?? "",
      unsubscribe: "(lien personnel de désabonnement)",
    }),
  };
}

/** Heure de départ d'une newsletter validée la nuit ; null dès qu'elle est passée, ou si elle est partie tout de suite. */
function heldUntil(sentAt: Date | null, now = new Date()) {
  const at = sentAt ? departNewsletter(sentAt) : null;
  return at && at > now ? at : null;
}

/** Envoie un exemplaire de test à l'adresse donnée (sans lien de désabonnement réel). */
export async function sendTest(ctx: AccessContext, id: string, to: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.manage");
  const c = await load(ctx, id, dbx);
  if (!z.string().email().safeParse(to.trim()).success) throw new CampaignError("Adresse de test invalide.");
  const cfg = await activeMailConfig(ctx.organizationId, dbx);
  if (!cfg) throw new CampaignError("Boîte d'envoi non configurée (Réglages › Connexions).");
  const [est] = await dbx
    .select({ name: schema.establishments.name })
    .from(schema.establishments)
    .where(eq(schema.establishments.id, c.establishmentId));
  const body = (await liveBookingText(c.body, ctx.organizationId, c.establishmentId, dbx)).text;
  await enqueueMail(
    dbx,
    ctx.organizationId,
    {
      kind: "campagne_test",
      to,
      subject: `[Test] ${personalize(c.subject, "Camille", est?.name)}`,
      text: campaignText(body, "Camille", {
        establishment: est?.name ?? "",
        unsubscribe: "(lien personnel dans l'envoi réel)",
      }),
    },
    cfg,
  );
  await writeAudit(dbx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "campaign.test",
    entityType: "campaign",
    entityId: id,
  });
}

/** Envoi réel : destinataires figés, un lien de désabonnement par personne, limites de Gmail respectées. */
export async function sendCampaign(
  ctx: AccessContext,
  id: string,
  today: string,
  dbx: DB = defaultDb,
  vue?: string,
  now: Date = new Date(),
  /** « Envoyer aux N premiers » : les autres la reçoivent par une suite. Sans lui, un groupe trop grand est refusé. */
  premiers?: number,
): Promise<{ recipients: number; heldUntil: Date | null; left: number }> {
  assertPermission(ctx, "marketing.manage");
  const c = await load(ctx, id, dbx);
  if (c.status !== "brouillon") throw new CampaignError("Campagne déjà envoyée.");
  if (vue && vue !== versionCampagne(c)) throw new CampaignError(CHANGE_AVANT_ENVOI);
  const reste = marqueurInconnu(c.subject) ?? marqueurInconnu(c.body);
  if (reste) throw new CampaignError(inconnu(reste));
  const [org] = await dbx
    .select({ isDemo: schema.organizations.isDemo })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, ctx.organizationId));
  if (org?.isDemo) throw new CampaignError("Organisation de démonstration : aucun e-mail n'est envoyé à des clients.");
  const cfg = await activeMailConfig(ctx.organizationId, dbx);
  if (!cfg)
    throw new CampaignError("Boîte d'envoi non configurée (Réglages › Connexions) : aucun e-mail ne peut partir.");
  const tous = await destinataires(ctx, c, today, dbx);
  const list = premiers && premiers > 0 && premiers <= MAX_PER_CAMPAIGN ? tous.slice(0, premiers) : tous;
  if (!list.length)
    throw new CampaignError(
      // Double clic : le premier envoi vient de partir, et ses clients ne sont plus à servir.
      (await load(ctx, id, dbx)).status === "brouillon"
        ? "Aucun client d'accord dans ce segment."
        : "Campagne déjà envoyée.",
    );
  if (list.length > MAX_PER_CAMPAIGN)
    throw new CampaignError(
      `${list.length} destinataires : ${MAX_PER_CAMPAIGN} au plus par campagne (limite de Gmail). Choisissez un segment plus précis.`,
    );
  const cr = schema.campaignRecipients;
  const notBefore = departNewsletter(now);
  const [est] = await dbx
    .select({ name: schema.establishments.name })
    .from(schema.establishments)
    .where(eq(schema.establishments.id, c.establishmentId));
  // Gardé avec la campagne : les liens suivis renvoient vers les liens de ce texte.
  const body = (await liveBookingText(c.body, ctx.organizationId, c.establishmentId, dbx)).text;

  await dbx.transaction(async (tx) => {
    // Deux campagnes envoyées au même instant : la seconde attend, puis compte aussi les e-mails de la première.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`campagne-envoi:${ctx.organizationId}`}))`);
    // Exactement le texte lu plus haut : une modification au même instant n'est ni perdue ni envoyée sans relecture.
    const claimed = await tx
      .update(schema.marketingCampaigns)
      .set({ status: "envoyee", body, sentAt: now, recipientsCount: list.length, updatedAt: new Date() })
      .where(
        and(
          eq(schema.marketingCampaigns.id, id),
          eq(schema.marketingCampaigns.status, "brouillon"),
          inchangee(c.updatedAt),
        ),
      )
      .returning({ id: schema.marketingCampaigns.id });
    if (!claimed.length)
      throw new CampaignError(
        (await load(ctx, id, tx as unknown as DB)).status === "brouillon"
          ? CHANGE_AVANT_ENVOI
          : "Campagne déjà envoyée.",
      );
    // Une suite partie à l'instant depuis une autre page : personne ne reçoit deux fois la même newsletter.
    const recue = await dejaRecue(ctx, c, tx);
    if (list.some(recue)) throw new CampaignError(CHANGE_AVANT_ENVOI);
    // Audit Marketing MK-13 (v0.583) : toute la file d'e-mails de la boîte du restaurant sur 24 h compte (confirmations de
    // réservation, bons de commande, campagnes…), pas seulement les campagnes ; une réserve reste pour les e-mails de service.
    const sentToday = await envoisDuJour(tx, ctx.organizationId, now);
    if (sentToday + list.length > MAX_MARKETING_PER_DAY)
      throw new CampaignError(
        `Limite d'envoi de Gmail : ${pluriel(Math.max(0, MAX_MARKETING_PER_DAY - sentToday), "destinataire possible", "destinataires possibles")} d'ici demain (${pluriel(sentToday, "e-mail déjà parti ou en attente", "e-mails déjà partis ou en attente")} en 24 h, une réserve est gardée pour les confirmations), ${list.length} prévus.`,
      );
    for (const p of list) {
      const token = randomBytes(24).toString("base64url");
      // Mesure seulement pour les clients qui l'ont acceptée (accord séparé, CNIL) : pixel + liens suivis.
      const track = p.tracking ? randomBytes(24).toString("base64url") : null;
      await tx.insert(cr).values({
        organizationId: ctx.organizationId,
        campaignId: id,
        customerId: p.id,
        email: p.email,
        unsubscribeTokenHash: hashToken(token),
        trackTokenHash: track ? hashToken(track) : null,
      });
      await enqueueMail(
        tx,
        ctx.organizationId,
        {
          kind: "campagne",
          to: p.email,
          subject: personalize(c.subject, p.firstName, est?.name),
          text: campaignText(body, p.firstName, {
            establishment: est?.name ?? "",
            unsubscribe: `${cfg.appUrl}/desabonnement#jeton=${token}`,
            trackLink: track ? (i) => `${cfg.appUrl}/api/campagne/lien/${track}/${i}` : undefined,
          }),
          listUnsubscribe: `${cfg.appUrl}/api/desabonnement?jeton=${encodeURIComponent(token)}`,
          notBefore,
          trackingPixel: track ? `${cfg.appUrl}/api/campagne/ouverture/${track}` : null,
        },
        cfg,
      );
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "campaign.send",
      entityType: "campaign",
      entityId: id,
      after: { recipients: list.length, segment: c.segment, measured: list.filter((p) => p.tracking).length },
    });
  });
  const left = tous.length - list.length;
  // La suite attend déjà dans la liste des newsletters : personne n'a à se rappeler demain qui ne l'a pas reçue.
  if (left) await suiteCampaign(ctx, id, today, dbx).catch(logged("suite d'une newsletter", null));
  return { recipients: list.length, heldUntil: notBefore, left };
}

/** Page publique de désabonnement : qui se désabonne (nom de l'établissement seulement, aucune donnée personnelle). */
export async function unsubscribeInfo(token: string, dbx: DB = defaultDb) {
  if (!token || token.length > 100) return null;
  const cr = schema.campaignRecipients;
  const [row] = await dbx
    .select({
      // Le client a pu redonner son accord depuis : l'ancien lien doit alors le désabonner, pas dire « c'est fait ».
      done: sql<boolean>`${cr.unsubscribedAt} is not null and not coalesce(${schema.customers.consentEmail}, false)`,
      establishment: schema.establishments.name,
      measured: sql<boolean>`${cr.trackTokenHash} is not null and coalesce(${schema.customers.consentEmailTracking}, false)`,
    })
    .from(cr)
    .innerJoin(schema.marketingCampaigns, eq(schema.marketingCampaigns.id, cr.campaignId))
    .innerJoin(schema.establishments, eq(schema.establishments.id, schema.marketingCampaigns.establishmentId))
    .leftJoin(schema.customers, eq(schema.customers.id, cr.customerId))
    .where(eq(cr.unsubscribeTokenHash, hashToken(token)))
    .limit(1);
  return row ? { establishment: row.establishment, done: !!row.done, measured: !!row.measured } : null;
}

/** Retire l'accord e-mail de la fiche client (et de toute fiche à la même adresse dans l'organisation). */
export async function unsubscribe(token: string, now: Date = new Date(), dbx: DB = defaultDb): Promise<boolean> {
  if (!token || token.length > 100) return false;
  const cr = schema.campaignRecipients;
  const [row] = await dbx
    .select()
    .from(cr)
    .where(eq(cr.unsubscribeTokenHash, hashToken(token)))
    .limit(1);
  if (!row) return false;
  await dbx.transaction(async (tx) => {
    await tx
      .update(cr)
      .set({ unsubscribedAt: row.unsubscribedAt ?? now })
      .where(eq(cr.id, row.id));
    await tx
      .update(schema.customers)
      .set({
        consentEmail: false,
        consentEmailTracking: false,
        consentTrackingAt: now,
        consentEmailAt: now,
        consentEmailSource: "desabonnement",
        consentAt: now,
        consentSource: "desabonnement",
        updatedAt: now,
      })
      .where(
        and(
          eq(schema.customers.organizationId, row.organizationId),
          sql`lower(${schema.customers.email}) = ${row.email}`,
          eq(schema.customers.consentEmail, true),
        ),
      );
    if (!row.unsubscribedAt)
      await writeAudit(tx, {
        organizationId: row.organizationId,
        userId: null,
        action: "campaign.unsubscribe",
        entityType: "customer",
        entityId: row.customerId,
        after: { campaignId: row.campaignId },
      });
  });
  return true;
}

/**
 * Retrait de la seule mesure (ouvertures et clics), aussi simple que l'accord : le client continue de recevoir les nouvelles,
 * sans pixel ni lien suivi. Vaut pour toute fiche à la même adresse dans l'organisation.
 */
export async function stopTracking(token: string, now: Date = new Date(), dbx: DB = defaultDb): Promise<boolean> {
  if (!token || token.length > 100) return false;
  const cr = schema.campaignRecipients;
  const [row] = await dbx
    .select()
    .from(cr)
    .where(eq(cr.unsubscribeTokenHash, hashToken(token)))
    .limit(1);
  if (!row) return false;
  await dbx.transaction(async (tx) => {
    const changed = await tx
      .update(schema.customers)
      .set({ consentEmailTracking: false, consentTrackingAt: now, updatedAt: now })
      .where(
        and(
          eq(schema.customers.organizationId, row.organizationId),
          sql`lower(${schema.customers.email}) = ${row.email}`,
          eq(schema.customers.consentEmailTracking, true),
        ),
      )
      .returning({ id: schema.customers.id });
    if (changed.length)
      await writeAudit(tx, {
        organizationId: row.organizationId,
        userId: null,
        action: "campaign.tracking_off",
        entityType: "customer",
        entityId: row.customerId,
        after: { campaignId: row.campaignId },
      });
  });
  return true;
}

/** Le client d'un envoi a-t-il toujours accepté la mesure ? (un retrait arrête tout enregistrement, même d'anciens e-mails) */
const stillMeasured = (cr: typeof schema.campaignRecipients) =>
  sql`exists (select 1 from ${schema.customers} cu where cu.id = ${cr.customerId} and cu.consent_email_tracking)`;

/**
 * Plafond des compteurs d'un destinataire (audit sécurité N-12) : un lien appelé en boucle ne gonfle plus les chiffres
 * (l'adresse est toujours renvoyée, seule l'écriture s'arrête).
 */
const MAX_COUNT = 50;

/** Pixel d'ouverture : première ouverture datée, nombre d'ouvertures. Rien n'est noté sans accord en cours. */
export async function recordOpen(trackToken: string, now: Date = new Date(), dbx: DB = defaultDb): Promise<void> {
  if (!trackToken || trackToken.length > 100) return;
  const cr = schema.campaignRecipients;
  await dbx
    .update(cr)
    .set({ openedAt: sql`coalesce(${cr.openedAt}, ${now})`, opens: sql`${cr.opens} + 1` })
    .where(and(eq(cr.trackTokenHash, hashToken(trackToken)), stillMeasured(cr), lt(cr.opens, MAX_COUNT)));
}

/**
 * Lien suivi n° index : renvoie l'adresse du lien d'origine de la campagne (jamais une adresse venue de la requête),
 * et note le clic (un clic vaut aussi ouverture) si le client a toujours accepté la mesure. Jeton inconnu : null.
 */
export async function recordClick(
  trackToken: string,
  index: number,
  now: Date = new Date(),
  dbx: DB = defaultDb,
): Promise<string | null> {
  if (!trackToken || trackToken.length > 100 || !Number.isInteger(index) || index < 0 || index > 200) return null;
  const cr = schema.campaignRecipients;
  const [row] = await dbx
    .select({
      id: cr.id,
      body: schema.marketingCampaigns.body,
      organizationId: schema.marketingCampaigns.organizationId,
      establishmentId: schema.marketingCampaigns.establishmentId,
    })
    .from(cr)
    .innerJoin(schema.marketingCampaigns, eq(schema.marketingCampaigns.id, cr.campaignId))
    .where(eq(cr.trackTokenHash, hashToken(trackToken)))
    .limit(1);
  if (!row) return null;
  const url = campaignLinks(personalize(row.body, null).trim())[index];
  if (!url) return null;
  await dbx
    .update(cr)
    .set({
      clickedAt: sql`coalesce(${cr.clickedAt}, ${now})`,
      clicks: sql`${cr.clicks} + 1`,
      openedAt: sql`coalesce(${cr.openedAt}, ${now})`,
    })
    .where(and(eq(cr.id, row.id), stillMeasured(cr), lt(cr.clicks, MAX_COUNT)));
  // Lien « Réserver » renouvelé depuis l'envoi : l'e-mail déjà reçu mène quand même à la page du moment (C04-356).
  return (await liveBookingText(url, row.organizationId, row.establishmentId, dbx)).text;
}

/** Les SMS ne partent pas d'ici : l'export donne tout le groupe, sauf pour une suite. */
const clientsSms = (ctx: AccessContext, c: Campagne, today: string, dbx: DB) =>
  suiteDe(c.segment)
    ? destinataires(ctx, c, today, dbx, "sms")
    : audience(ctx, c.establishmentId, c.segment, today, dbx, "sms");

/**
 * Version SMS : ALTAIR n'envoie aucun SMS (aucun prestataire relié). Export des numéros des clients d'accord SMS du segment,
 * avec le message personnalisé, pour un outil d'envoi choisi par le restaurant. Export tracé (données personnelles).
 */
export async function smsExport(ctx: AccessContext, id: string, today: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.manage");
  const c = await load(ctx, id, dbx);
  if (!c.smsText) throw new CampaignError("Cette campagne n'a pas de version SMS.");
  const list = await clientsSms(ctx, c, today, dbx);
  const sms = (await liveBookingText(c.smsText, ctx.organizationId, c.establishmentId, dbx)).text;
  const [est] = await dbx
    .select({ name: schema.establishments.name })
    .from(schema.establishments)
    .where(eq(schema.establishments.id, c.establishmentId));
  await writeAudit(dbx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "campaign.sms_export",
    entityType: "campaign",
    entityId: id,
    after: { recipients: list.length, segment: c.segment },
  });
  return {
    title: c.title,
    rows: list.map((p) => ({
      phone: p.phone!,
      firstName: p.firstName ?? "",
      message: personalize(sms, p.firstName, est?.name),
    })),
  };
}

/**
 * Chiffre estimé généré par une campagne envoyée : couverts des réservations honorées des destinataires dans les 30 jours
 * × panier moyen TTC par couvert de l'établissement sur la même fenêtre. Corrélation, jamais un résultat comptable.
 * Réservé aux personnes qui voient la finance ; sinon null.
 */
export async function campaignReturn(
  ctx: AccessContext,
  c: { establishmentId: string; sentAt: Date | null; results: { honoredCovers: number } | null },
  today: string,
  dbx: DB = defaultDb,
): Promise<Figure | null> {
  if (!canReadResult(ctx) || !c.sentAt || !c.results) return null;
  const from = parisDate(c.sentAt);
  const end = new Date(Date.parse(`${from}T12:00:00Z`) + (RESULT_DAYS - 1) * 86_400_000).toISOString().slice(0, 10);
  const period = { from, to: end < today ? end : today < from ? from : today };
  const res = await getOperatingResult(ctx, [c.establishmentId], period, dbx, { sansSalaires: true });
  const o = {
    period,
    status: "estimated" as const,
    reliability: "low" as const,
    isDemo: res.averageTicketTtc.isDemo,
    formula: `couverts des réservations honorées des destinataires dans les ${RESULT_DAYS} jours × panier moyen TTC par couvert de la période (corrélation, pas une preuve)`,
    sources: [
      "Réservations des destinataires — ALTAIR Réservations",
      "Ventes importées (CSV) — module ALTAIR Ventes ; Cashpad reste la caisse officielle",
    ],
    evidence: res.averageTicketTtc.evidence,
  };
  if (res.averageTicketTtc.value === null)
    return missingFigure(
      "campaign.return",
      "Chiffre estimé généré",
      "EUR",
      "Panier moyen par couvert indisponible : ventes avec couverts à importer sur la période.",
      o,
    );
  return eurFigure(
    "campaign.return",
    "Chiffre estimé généré",
    Money.of(res.averageTicketTtc.value).mul(String(c.results.honoredCovers)),
    o,
  );
}
