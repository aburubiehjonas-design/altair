/**
 * DUERP (document unique d'évaluation des risques professionnels, §15.4, v0.93, ADR-103).
 *
 * Règles (CLAUDE.md) :
 * - assertPermission (compliance.view pour lire, compliance.manage pour écrire), filtrage organization_id, requireEstablishment,
 *   writeAudit pour toute écriture.
 * - Modèle « à valider par un professionnel » : ALTAIR propose des unités et des dangers génériques, jamais de cotation ni de
 *   mesure présumée ; le rythme de mise à jour affiché est celui de service-public (DUERP_UPDATE_RULE).
 * - Le brouillon reste modifiable ; publier fige un instantané numéroté (duerp_versions, ajout seul en base) : l'historique
 *   demandé au §15.4 est donc conservé tel qu'il a été publié.
 */
import { and, asc, desc, eq, gt, gte, inArray, isNotNull, isNull, lte, max, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { allFor } from "@/lib/db/concurrency";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import {
  ACTION_STATUSES,
  DUERP_DISCLAIMER,
  DUERP_TEMPLATE,
  GRAVITY,
  PRIORITY_LABEL,
  PROBABILITY,
  actionLate,
  actionStatusLabel,
  duerpChanges,
  duerpState,
  hazardLabel,
  isHazard,
  riskPriority,
} from "@/lib/compliance/duerp";
import { renderPdf, type Block } from "@/lib/documents/pdf";
import { accidentStops } from "@/lib/services/compliance/accident-stops";
import { movedSince } from "@/lib/services/compliance/demenagement";
import { ComplianceError } from "@/lib/services/compliance/compliance";
import { isCalendarDay } from "@/lib/format/date-heure";
import { addDays } from "@/lib/team/planning";
import { yearTooFar } from "@/lib/format/echeance-loin";
import { todayParis } from "@/lib/web/scope";
import { writeAudit } from "@/lib/services/core/audit";
import { DOUBLE_GESTE_SECONDES, dejaSaisi, unSeulGeste } from "@/lib/services/core/double-geste";
import { requireEstablishment } from "@/lib/services/core/scope";
import { myEmployee } from "@/lib/services/team/my-employee";

const U = schema.duerpUnits,
  R = schema.duerpRisks,
  V = schema.duerpVersions;
const isUuid = (v: string) => z.string().uuid().safeParse(v).success;
const fr = (iso: string) => iso.split("-").reverse().join("/");
/** Enregistrer sans rien changer ne modifie pas le document : la version publiée reste à jour (C06-099). */
const unchanged = <T extends object>(row: T, v: Partial<T>) =>
  (Object.keys(v) as (keyof T)[]).every((k) => row[k] === v[k]);
const daysBetween = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / 86_400_000;

const text = (max: number, label: string) => z.string().trim().max(max, `${label} : ${max} caractères au maximum`);
const optText = (max: number, label: string) =>
  z
    .union([z.string(), z.null()])
    .optional()
    .transform((v) => (v ?? "").trim() || null)
    .refine((v) => v === null || v.length <= max, `${label} : ${max} caractères au maximum`);
const level = (label: string) =>
  z
    .union([z.number(), z.string(), z.null()])
    .optional()
    .transform((v) => (v === undefined || v === null || v === "" ? null : Number(v)))
    .refine((v) => v === null || (Number.isInteger(v) && v >= 1 && v <= 4), `${label} : de 1 à 4`);

export const unitSchema = z.object({
  name: text(80, "Nom").min(1, "Nom de l'unité obligatoire"),
  description: optText(300, "Description"),
  headcount: z
    .union([z.number(), z.string(), z.null()])
    .optional()
    .transform((v) => (v === undefined || v === null || v === "" ? null : Number(v)))
    .refine(
      (v) => v === null || (Number.isInteger(v) && v >= 0 && v <= 100000),
      "Personnes exposées : nombre entier positif",
    ),
});
export const riskSchema = z
  .object({
    hazard: z.string().refine(isHazard, "Famille de danger inconnue"),
    situation: text(500, "Situation").min(1, "Décrivez la situation dangereuse"),
    existingMeasures: optText(1000, "Mesures existantes"),
    gravity: level("Gravité"),
    probability: level("Probabilité"),
    plannedAction: optText(1000, "Action prévue"),
    actionOwner: optText(120, "Responsable"),
    actionDue: z
      .union([z.string(), z.null()])
      .optional()
      .transform((v) => (v ?? "").trim() || null)
      .refine((v) => v === null || isCalendarDay(v), "Échéance invalide")
      .superRefine((v, c) => {
        const far = v && isCalendarDay(v) ? yearTooFar(todayParis(), v) : null;
        if (far) c.addIssue({ code: "custom", message: far });
      }),
    actionStatus: z
      .union([z.enum(ACTION_STATUSES.map((s) => s.code) as [string, ...string[]]), z.literal(""), z.null()])
      .optional()
      .transform((v) => v || null),
  })
  // Sans action, le responsable et l'échéance ne s'affichaient nulle part et ne rappelaient rien (C06-045).
  .refine((r) => r.plannedAction || (!r.actionStatus && !r.actionOwner && !r.actionDue), {
    message: "Décrivez l'action prévue, ou videz le responsable, l'échéance et l'état",
    path: ["plannedAction"],
  })
  .transform((r) => ({ ...r, actionStatus: r.plannedAction ? (r.actionStatus ?? "a_faire") : null }));
export type UnitInput = z.input<typeof unitSchema>;
export type RiskInput = z.input<typeof riskSchema>;

/* ───────────── Lecture ───────────── */

/** Versions notées comme envoyées au service de santé au travail : le dernier geste du journal l'emporte (C06-166). */
async function sentVersions(
  organizationId: string,
  versions: readonly { id: string }[],
  dbx: Pick<DB, "select">,
): Promise<Map<string, Date>> {
  if (!versions.length) return new Map();
  const G = schema.auditLog;
  const rows = await dbx
    .select({ id: G.entityId, action: G.action, at: G.createdAt })
    .from(G)
    .where(
      and(
        eq(G.organizationId, organizationId),
        eq(G.entityType, "duerp_version"),
        inArray(
          G.entityId,
          versions.map((v) => v.id),
        ),
        inArray(G.action, ["duerp.sent", "duerp.unsent"]),
      ),
    )
    .orderBy(asc(G.createdAt), asc(G.id));
  const out = new Map<string, Date>();
  for (const r of rows) {
    if (r.action === "duerp.sent") out.set(r.id!, r.at);
    else out.delete(r.id!);
  }
  return out;
}

/** « C'est envoyé » au service de santé au travail, ou l'inverse après une erreur. ALTAIR n'envoie rien lui-même. */
export async function markDuerpSent(ctx: AccessContext, versionId: string, sent: boolean, dbx: DB = defaultDb) {
  assertPermission(ctx, "compliance.manage");
  if (!isUuid(versionId)) throw new ComplianceError("Version introuvable.");
  await dbx.transaction(async (tx) => {
    const [v] = await tx
      .select({ id: V.id, versionNo: V.versionNo, establishmentId: V.establishmentId })
      .from(V)
      .where(and(eq(V.id, versionId), eq(V.organizationId, ctx.organizationId)));
    if (!v) throw new ComplianceError("Version introuvable.");
    await requireEstablishment(ctx, v.establishmentId, tx as unknown as DB);
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`duerp-sent:${v.id}`}))`);
    if ((await sentVersions(ctx.organizationId, [v], tx)).has(v.id) === sent)
      throw new ComplianceError(
        sent ? "Cette version est déjà notée comme envoyée." : "Cette version n'est pas notée comme envoyée.",
      );
    await audit(tx, ctx, sent ? "duerp.sent" : "duerp.unsent", "duerp_version", v.id, null, { versionNo: v.versionNo });
  });
}

export async function getDuerp(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb, today = todayParis()) {
  assertPermission(ctx, "compliance.view");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const units = await dbx
    .select()
    .from(U)
    .where(and(eq(U.organizationId, ctx.organizationId), eq(U.establishmentId, est.id), isNull(U.archivedAt)))
    .orderBy(asc(U.position), asc(U.createdAt));
  const risks = await dbx
    .select()
    .from(R)
    .where(and(eq(R.organizationId, ctx.organizationId), eq(R.establishmentId, est.id), isNull(R.archivedAt)))
    .orderBy(asc(R.createdAt));
  const versions = await dbx
    .select({
      id: V.id,
      versionNo: V.versionNo,
      note: V.note,
      publishedAt: V.publishedAt,
      publishedByName: V.publishedByName,
    })
    .from(V)
    .where(and(eq(V.organizationId, ctx.organizationId), eq(V.establishmentId, est.id)))
    .orderBy(desc(V.versionNo));
  const sent = await sentVersions(ctx.organizationId, versions, dbx);
  const last = versions[0] ?? null;
  const changed = last ? await duerpChangedSince(ctx.organizationId, est.id, last.publishedAt, dbx) : false;
  const withPriority = (r: (typeof risks)[number]) => ({
    ...r,
    ...riskPriority(r.gravity, r.probability),
    late: actionLate(r, today),
  });
  const all = risks.map(withPriority);
  return {
    establishment: { id: est.id, name: est.name },
    units: units.map((u) => ({
      ...u,
      risks: all.filter((r) => r.unitId === u.id).sort((a, b) => (b.score ?? -1) - (a.score ?? -1)),
    })),
    versions: versions.map((v) => ({ ...v, sentAt: sent.get(v.id) ?? null })),
    state: duerpState(last ? todayParis(last.publishedAt) : null, changed, today),
    counts: {
      risks: all.length,
      toEvaluate: all.filter((r) => r.priority === "a_evaluer").length,
      high: all.filter((r) => r.priority === "elevee").length,
      openActions: all.filter((r) => r.actionStatus && r.actionStatus !== "faite").length,
      lateActions: all.filter((r) => r.late).length,
      fromTemplate: all.filter((r) => r.fromTemplate).length,
    },
  };
}

/**
 * Ce qu'il faut savoir avant de publier : le dernier accident depuis la version (C06-208), un déménagement (C06-392) et ce qui change par rapport à elle
 * (C06-209). La date de l'accident suit la même règle que son rappel et que le registre : gestion de la conformité seulement.
 */
export async function duerpReview(
  ctx: AccessContext,
  d: Awaited<ReturnType<typeof getDuerp>>,
  dbx: DB = defaultDb,
  today = todayParis(),
) {
  assertPermission(ctx, "compliance.view");
  const last = d.versions[0];
  if (!last) return { accident: null, moved: null, changes: null };
  const est = await requireEstablishment(ctx, d.establishment.id, dbx);
  const accident = hasPermission(ctx, "compliance.manage")
    ? await accidentSince(ctx.organizationId, est.id, last.publishedAt, today, dbx)
    : null;
  const moved = await movedSince(ctx.organizationId, est.id, last.publishedAt, dbx);
  if (d.state !== "a_publier") return { accident, moved, changes: null };
  const [v] = await dbx
    .select({ snapshot: V.snapshot })
    .from(V)
    .where(and(eq(V.id, last.id), eq(V.organizationId, ctx.organizationId), eq(V.establishmentId, est.id)));
  return { accident, moved, changes: v ? duerpChanges((v.snapshot as DuerpSnapshot).units, d.units) : null };
}

/**
 * Une unité ou un risque ajouté, modifié ou retiré après la dernière version publiée, publiée à `at` ? Un geste annulé (risque
 * supprimé puis remis, action notée faite puis reprise) ne change rien : l'accueil, la cloche et le dossier du contrôleur
 * demandaient quand même de publier (C06-373). Le contenu n'est comparé que si une ligne a bougé.
 */
export async function duerpChangedSince(
  organizationId: string,
  establishmentId: string,
  at: Date,
  dbx: DB,
): Promise<boolean> {
  const after = (t: typeof U | typeof R) =>
    dbx
      .select({ id: t.id })
      .from(t)
      .where(and(eq(t.organizationId, organizationId), eq(t.establishmentId, establishmentId), gt(t.updatedAt, at)))
      .limit(1);
  const [units, risks] = await allFor(dbx, [() => after(U), () => after(R)]);
  if (!units.length && !risks.length) return false;
  const [[last], nowUnits, nowRisks] = await allFor(dbx, [
    () =>
      dbx
        .select({ snapshot: V.snapshot })
        .from(V)
        .where(and(eq(V.organizationId, organizationId), eq(V.establishmentId, establishmentId)))
        .orderBy(desc(V.versionNo))
        .limit(1),
    () =>
      dbx
        .select()
        .from(U)
        .where(and(eq(U.organizationId, organizationId), eq(U.establishmentId, establishmentId), isNull(U.archivedAt))),
    () =>
      dbx
        .select()
        .from(R)
        .where(and(eq(R.organizationId, organizationId), eq(R.establishmentId, establishmentId), isNull(R.archivedAt))),
  ]);
  if (!last) return true;
  const current = nowUnits.map((u) => ({ ...u, risks: nowRisks.filter((r) => r.unitId === u.id) }));
  return duerpChanges((last.snapshot as DuerpSnapshot).units, current).length > 0;
}

/** Un accident noté après la version a pu arriver un peu avant elle. */
const LATE_NOTE_DAYS = 60;

/**
 * Dernier accident du travail depuis la version publiée : accident bénin du registre, ou arrêt « accident du travail » noté
 * au planning (C06-168). Seuls les bénins comptaient, les plus graves jamais (C06-139). La suite d'un même arrêt (trois jours
 * au plus après la fin du précédent) n'est pas un nouvel accident. Le jour même de la publication, il compte s'il a été noté
 * après elle (C06-150). Arrivé avant mais noté après, il compte aussi : la version ne pouvait pas le connaître (C06-384). Au-delà
 * de deux mois, c'est un ancien registre recopié. Une date seulement : ni la personne ni les détails.
 */
export async function accidentSince(
  organizationId: string,
  establishmentId: string,
  published: Date,
  today: string,
  dbx: DB,
): Promise<string | null> {
  const since = todayParis(published);
  const late = addDays(since, -LATE_NOTE_DAYS);
  const A = schema.accidentRecords;
  const [minor, stops] = await allFor(dbx, [
    () =>
      dbx
        .select({ on: max(A.occurredOn) })
        .from(A)
        .where(
          and(
            eq(A.organizationId, organizationId),
            eq(A.establishmentId, establishmentId),
            isNull(A.cancelledAt),
            or(
              gt(A.occurredOn, since),
              and(
                gte(A.occurredOn, late),
                gt(A.createdAt, published),
                // Accident déjà noté avant la publication, puis corrigé : ce n'est pas un nouvel accident.
                sql`not exists (select 1 from accident_records p where p.establishment_id = ${A.establishmentId} and p.occurred_on = ${A.occurredOn} and p.cancelled_at is not null and p.created_at <= ${published.toISOString()}::timestamptz)`,
                // Même chose si sa date a été corrigée : le journal garde quel numéro remplace quel autre.
                sql`not exists (
                  with recursive versions(no) as (
                    select ${A.recordNo}
                    union
                    select (g.after->>'corrects')::int from versions v
                    join accident_records x on x.establishment_id = ${A.establishmentId} and x.record_no = v.no
                    join audit_log g on g.organization_id = x.organization_id and g.entity_id = x.id::text
                      and g.action = 'accident.correct'
                  )
                  select 1 from versions v
                  join accident_records p on p.establishment_id = ${A.establishmentId} and p.record_no = v.no
                  where p.created_at <= ${published.toISOString()}::timestamptz)`,
              ),
            ),
          ),
        ),
    // Une semaine de marge : un arrêt commencé avant la version n'est pas un nouvel accident.
    () => accidentStops(organizationId, { establishmentId }, addDays(late, -7), ["accident_travail"], dbx),
  ]);
  const later = stops
    .filter((x) => x.from <= today && (x.from > since || (x.from >= late && x.notedAt > published)))
    .map((x) => x.from);
  return [minor[0]?.on, ...later].reduce<string | null>((a, x) => (x && (!a || x > a) ? x : a), null);
}

/** Un brouillon se finit en plusieurs fois : on ne le rappelle qu'après une semaine sans y toucher. */
const DRAFT_QUIET_DAYS = 7;

/**
 * Ce qu'il faut rappeler sur le DUERP (accueil, cloche) : actions dépassées, version de plus d'un an, brouillon laissé sans
 * publication (`draft` : jamais publié, ou changements oubliés), accident du travail arrivé depuis (`accident`, sa date), locaux
 * changés depuis (`moved`). `within` ajoute les actions prévues dans ce nombre de jours
 * (`soon`). L'appelant a vérifié les droits.
 */
export async function duerpReminders(
  organizationId: string,
  establishmentId: string,
  today: string,
  dbx: DB,
  within = 0,
) {
  const [[last], open, [work], [unit]] = await Promise.all([
    dbx
      .select({ at: V.publishedAt })
      .from(V)
      .where(and(eq(V.organizationId, organizationId), eq(V.establishmentId, establishmentId)))
      .orderBy(desc(V.versionNo))
      .limit(1),
    dbx
      .select({ action: R.plannedAction, due: R.actionDue })
      .from(R)
      .where(
        and(
          eq(R.organizationId, organizationId),
          eq(R.establishmentId, establishmentId),
          isNull(R.archivedAt),
          ne(R.actionStatus, "faite"),
          lte(R.actionDue, sql`${today}::date + ${within}::int`),
        ),
      )
      // Même échéance : toujours la même action nommée d'un affichage à l'autre.
      .orderBy(asc(R.actionDue), asc(R.createdAt), asc(R.id)),
    // Lignes retirées comprises : retirer un risque est aussi un changement à publier.
    dbx
      .select({ kept: sql<number>`count(*) filter (where ${R.archivedAt} is null)::int`, touched: max(R.updatedAt) })
      .from(R)
      .where(and(eq(R.organizationId, organizationId), eq(R.establishmentId, establishmentId))),
    // Unité renommée, ajoutée ou retirée sans toucher aux risques : la version publiée ne le dit pas non plus (C06-092).
    dbx
      .select({ touched: max(U.updatedAt) })
      .from(U)
      .where(and(eq(U.organizationId, organizationId), eq(U.establishmentId, establishmentId))),
  ]);
  const publishedOn = last ? todayParis(last.at) : null;
  const old = duerpState(publishedOn, false, today) === "a_relire";
  const accident = last ? await accidentSince(organizationId, establishmentId, last.at, today, dbx) : null;
  const moved = last ? await movedSince(organizationId, establishmentId, last.at, dbx) : null;
  const touched = !work?.kept ? null : unit?.touched && unit.touched > work.touched! ? unit.touched : work.touched;
  const left = !!touched && daysBetween(todayParis(touched), today) >= DRAFT_QUIET_DAYS;
  const draft = !left
    ? null
    : !last
      ? ("jamais" as const)
      : touched > last.at && !old && (await duerpChangedSince(organizationId, establishmentId, last.at, dbx))
        ? ("modifie" as const)
        : null;
  return {
    publishedOn,
    old,
    accident,
    moved,
    late: open.filter((x) => x.due! < today),
    soon: within ? open.filter((x) => x.due! >= today) : [],
    draft,
  };
}

/* ───────────── Écriture ───────────── */

async function audit(
  tx: Parameters<Parameters<DB["transaction"]>[0]>[0],
  ctx: AccessContext,
  action: string,
  entityType: string,
  entityId: string | null,
  before: unknown,
  after: unknown,
) {
  await writeAudit(tx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action,
    entityType,
    entityId,
    before: before ?? null,
    after: after ?? null,
  });
}

/**
 * Charge le modèle restaurant (unités et dangers proposés, sans cotation). Refusé si le DUERP contient déjà des unités.
 * `units` : celles que le restaurant a vraiment ; sans bar ni livraisons, il fallait les supprimer après coup (C06-193).
 */
export async function loadDuerpTemplate(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
  units: readonly string[] = DUERP_TEMPLATE.map((t) => t.unit),
) {
  assertPermission(ctx, "compliance.manage");
  const template = DUERP_TEMPLATE.filter((t) => units.includes(t.unit));
  if (!template.length) throw new ComplianceError("Cochez au moins une unité de travail.");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  return dbx.transaction(async (tx) => {
    const risks = await fillEmptyDuerp(
      ctx,
      est.id,
      template.map((t) => ({ name: t.unit, description: t.description, risks: t.risks })),
      true,
      tx,
    );
    await audit(tx, ctx, "duerp.template_load", "establishment", est.id, null, { units: template.length, risks });
    return { units: template.length, risks };
  });
}

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

/** Unités et risques sans cotation, écrits dans un document unique encore vide. */
async function fillEmptyDuerp(
  ctx: AccessContext,
  establishmentId: string,
  units: readonly {
    name: string;
    description: string | null;
    risks: readonly { hazard: string; situation: string }[];
  }[],
  fromTemplate: boolean,
  tx: Tx,
): Promise<number> {
  await unSeulGeste(tx, `duerp-modele:${establishmentId}`);
  const [some] = await tx
    .select({ id: U.id })
    .from(U)
    .where(and(eq(U.organizationId, ctx.organizationId), eq(U.establishmentId, establishmentId), isNull(U.archivedAt)))
    .limit(1);
  if (some)
    throw new ComplianceError(
      fromTemplate
        ? "Le DUERP contient déjà des unités de travail : le modèle ne se charge que sur un DUERP vide."
        : "Ce document unique contient déjà des lieux de travail : la copie ne se fait que dans un document vide.",
    );
  let risks = 0;
  for (const [i, t] of units.entries()) {
    const [u] = await tx
      .insert(U)
      .values({
        organizationId: ctx.organizationId,
        establishmentId,
        name: t.name,
        description: t.description,
        position: i,
      })
      .returning();
    if (!t.risks.length) continue;
    await tx.insert(R).values(
      t.risks.map((r) => ({
        organizationId: ctx.organizationId,
        establishmentId,
        unitId: u!.id,
        hazard: r.hazard,
        situation: r.situation,
        fromTemplate,
      })),
    );
    risks += t.risks.length;
  }
  return risks;
}

/** Autres restaurants dont le document unique peut servir de départ : ceux de la personne, avec au moins un risque. */
export async function duerpSources(
  ctx: AccessContext,
  establishments: readonly { id: string; name: string }[],
  dbx: DB = defaultDb,
): Promise<{ id: string; name: string; risks: number }[]> {
  assertPermission(ctx, "compliance.manage");
  if (!establishments.length) return [];
  for (const e of establishments) await requireEstablishment(ctx, e.id, dbx);
  const rows = await dbx
    .select({ id: R.establishmentId, risks: sql<number>`count(*)::int` })
    .from(R)
    .where(
      and(
        eq(R.organizationId, ctx.organizationId),
        inArray(
          R.establishmentId,
          establishments.map((e) => e.id),
        ),
        isNull(R.archivedAt),
      ),
    )
    .groupBy(R.establishmentId);
  return establishments.flatMap((e) => {
    const risks = rows.find((r) => r.id === e.id)?.risks ?? 0;
    return risks ? [{ id: e.id, name: e.name, risks }] : [];
  });
}

/**
 * Reprend les unités et les risques d'un autre restaurant : le deuxième repartait du modèle, sans ce qui avait été ajouté au
 * premier (C06-196). Ni notes, ni mesures, ni actions : elles se décident sur place.
 */
export async function copyDuerp(ctx: AccessContext, fromId: string, toId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "compliance.manage");
  const from = await requireEstablishment(ctx, fromId, dbx);
  const to = await requireEstablishment(ctx, toId, dbx);
  if (from.id === to.id) throw new ComplianceError("Choisissez un autre restaurant.");
  return dbx.transaction(async (tx) => {
    const { units } = await getDuerp(ctx, from.id, tx as unknown as DB);
    if (!units.some((u) => u.risks.length))
      throw new ComplianceError("Le document unique de ce restaurant ne contient aucun risque.");
    const risks = await fillEmptyDuerp(ctx, to.id, units, false, tx);
    await audit(tx, ctx, "duerp.copy", "establishment", to.id, null, { from: from.name, units: units.length, risks });
    return { units: units.length, risks };
  });
}

/**
 * Unité à modifier, verrouillée : un risque ajouté pendant que quelqu'un retire l'unité restait actif dans une unité
 * retirée, compté et rappelé sans être visible nulle part (C06-121).
 */
async function loadUnit(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new PermissionDeniedError("establishment");
  const [u] = await dbx
    .select()
    .from(U)
    .where(and(eq(U.id, id), eq(U.organizationId, ctx.organizationId)))
    .for("no key update");
  if (!u) throw new ComplianceError("Unité de travail introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, u.establishmentId, dbx);
  if (u.archivedAt) throw new ComplianceError("Unité de travail supprimée.");
  return u;
}

/**
 * Risque à modifier, verrouillé comme son unité : une action marquée « Terminée » pendant que quelqu'un enregistrait le même
 * risque effaçait ce qu'il venait d'écrire dans les mesures existantes (C06-292).
 */
async function loadRisk(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new PermissionDeniedError("establishment");
  const [r] = await dbx
    .select()
    .from(R)
    .where(and(eq(R.id, id), eq(R.organizationId, ctx.organizationId)))
    .for("no key update");
  if (!r) throw new ComplianceError("Risque introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, r.establishmentId, dbx);
  if (r.archivedAt) throw new ComplianceError("Risque supprimé.");
  return r;
}

const uniqueName = (e: unknown) =>
  e instanceof Error && /duerp_units_name_uq/.test(`${e.message} ${(e as { cause?: Error }).cause?.message ?? ""}`);

export async function saveDuerpUnit(
  ctx: AccessContext,
  input: UnitInput & { establishmentId: string; id?: string | null },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "compliance.manage");
  const v = unitSchema.parse(input);
  try {
    return await dbx.transaction(async (tx) => {
      if (input.id) {
        const before = await loadUnit(ctx, input.id, tx);
        if (unchanged(before, v)) return before;
        const [row] = await tx
          .update(U)
          .set({ ...v, updatedAt: new Date() })
          .where(and(eq(U.id, before.id), eq(U.organizationId, ctx.organizationId)))
          .returning();
        await audit(
          tx,
          ctx,
          "duerp.unit_update",
          "duerp_unit",
          before.id,
          { name: before.name, description: before.description, headcount: before.headcount },
          v,
        );
        return row!;
      }
      if (!isUuid(input.establishmentId)) throw new PermissionDeniedError("establishment");
      const est = await requireEstablishment(ctx, input.establishmentId, tx);
      const [{ max }] = (await tx
        .select({ max: sql<number>`coalesce(max(${U.position}), -1)::int` })
        .from(U)
        .where(and(eq(U.organizationId, ctx.organizationId), eq(U.establishmentId, est.id)))) as [{ max: number }];
      const [row] = await tx
        .insert(U)
        .values({ organizationId: ctx.organizationId, establishmentId: est.id, ...v, position: Number(max) + 1 })
        .returning();
      await audit(tx, ctx, "duerp.unit_create", "duerp_unit", row!.id, null, v);
      return row!;
    });
  } catch (e) {
    if (uniqueName(e)) throw new ComplianceError("Une unité de travail porte déjà ce nom.");
    throw e;
  }
}

/** Suppression d'une unité (archivage, avec ses risques) : les versions publiées gardent leur contenu. */
export async function archiveDuerpUnit(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "compliance.manage");
  return dbx.transaction(async (tx) => {
    const u = await loadUnit(ctx, id, tx);
    const now = new Date();
    await tx
      .update(R)
      .set({ archivedAt: now, updatedAt: now })
      .where(and(eq(R.unitId, u.id), eq(R.organizationId, ctx.organizationId), isNull(R.archivedAt)));
    await tx
      .update(U)
      .set({ archivedAt: now, updatedAt: now })
      .where(and(eq(U.id, u.id), eq(U.organizationId, ctx.organizationId)));
    await audit(tx, ctx, "duerp.unit_archive", "duerp_unit", u.id, { name: u.name }, null);
  });
}

export async function saveDuerpRisk(
  ctx: AccessContext,
  input: RiskInput & { unitId: string; id?: string | null },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "compliance.manage");
  const v = riskSchema.parse(input);
  return dbx.transaction(async (tx) => {
    if (input.id) {
      const before = await loadRisk(ctx, input.id, tx);
      if (unchanged(before, v)) return { ...before, reopened: false };
      // Une autre action, avec une autre échéance, écrite à la place d'une action faite : l'état « Faite » restait et la
      // nouvelle n'était ni suivie ni rappelée (C06-101). Corriger seulement le texte ou la date ne rouvre rien.
      const reopened =
        before.actionStatus === "faite" &&
        v.actionStatus === "faite" &&
        !!v.actionDue &&
        v.actionDue !== before.actionDue &&
        v.plannedAction !== before.plannedAction;
      // Un texte de mesures écrit en même temps par la personne l'emporte.
      const existingMeasures =
        v.actionStatus === "faite" && before.actionStatus !== "faite" && v.existingMeasures === before.existingMeasures
          ? withDoneAction(v.existingMeasures, v.plannedAction!)
          : before.actionStatus === "faite" &&
              v.actionStatus !== "faite" &&
              v.plannedAction === before.plannedAction &&
              v.actionDue === before.actionDue &&
              v.existingMeasures === before.existingMeasures
            ? withoutDoneAction(v.existingMeasures, v.plannedAction)
            : v.existingMeasures;
      const [row] = await tx
        .update(R)
        .set({ ...v, existingMeasures, actionStatus: reopened ? "a_faire" : v.actionStatus, updatedAt: new Date() })
        .where(and(eq(R.id, before.id), eq(R.organizationId, ctx.organizationId)))
        .returning();
      const pick = (r: typeof before) => ({
        hazard: r.hazard,
        situation: r.situation,
        existingMeasures: r.existingMeasures,
        gravity: r.gravity,
        probability: r.probability,
        plannedAction: r.plannedAction,
        actionOwner: r.actionOwner,
        actionDue: r.actionDue,
        actionStatus: r.actionStatus,
      });
      await audit(tx, ctx, "duerp.risk_update", "duerp_risk", before.id, pick(before), pick(row!));
      return { ...row!, reopened };
    }
    const u = await loadUnit(ctx, input.unitId, tx);
    const saisie = { organizationId: ctx.organizationId, establishmentId: u.establishmentId, unitId: u.id, ...v };
    const deja = await dejaSaisi(tx, R, `risque:${u.id}`, { ...saisie, archivedAt: null });
    if (deja) return { ...deja, reopened: false };
    const [row] = await tx.insert(R).values(saisie).returning();
    await audit(tx, ctx, "duerp.risk_create", "duerp_risk", row!.id, null, v);
    return { ...row!, reopened: false };
  });
}

/**
 * Une action faite devient une mesure existante : la version publiée ensuite disait encore « Mesures existantes : à
 * compléter » (C06-192). Trop long pour le champ, ou déjà écrit : le texte ne change pas.
 */
export function withDoneAction(measures: string | null, action: string): string | null {
  if (!measures) return action;
  if (measures.toLowerCase().includes(action.toLowerCase())) return measures;
  const next = `${measures.replace(/[.;\s]+$/, "")}. ${action}`;
  return next.length <= 1000 ? next : measures;
}

/**
 * L'inverse, pour une action marquée faite par erreur : la même action, à la même date, redevient à faire. Sa phrase restait
 * dans les mesures existantes, et la version publiée ensuite annonçait une protection qui n'existe pas (C06-263).
 */
export function withoutDoneAction(measures: string | null, action: string | null): string | null {
  if (!measures || !action) return measures;
  if (measures === action) return null;
  return measures.endsWith(`. ${action}`) ? measures.slice(0, -action.length - 1) : measures;
}

/** Action de prévention terminée, en un geste depuis la liste des actions. La cotation reste à revoir par la personne. */
export async function completeDuerpAction(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "compliance.manage");
  return dbx.transaction(async (tx) => {
    const r = await loadRisk(ctx, id, tx);
    if (!r.plannedAction) throw new ComplianceError("Ce risque n'a pas d'action prévue.");
    const existingMeasures = withDoneAction(r.existingMeasures, r.plannedAction);
    const [row] = await tx
      .update(R)
      .set({ actionStatus: "faite", existingMeasures, updatedAt: new Date() })
      .where(and(eq(R.id, r.id), eq(R.organizationId, ctx.organizationId), ne(R.actionStatus, "faite")))
      .returning({ id: R.id });
    // Déjà terminée (double appui, deux personnes) : rien à refaire ni à journaliser.
    if (row)
      await audit(
        tx,
        ctx,
        "duerp.risk_update",
        "duerp_risk",
        r.id,
        { actionStatus: r.actionStatus, existingMeasures: r.existingMeasures },
        { actionStatus: "faite", existingMeasures },
      );
  });
}

export async function archiveDuerpRisk(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "compliance.manage");
  return dbx.transaction(async (tx) => {
    const r = await loadRisk(ctx, id, tx);
    await tx
      .update(R)
      .set({ archivedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(R.id, r.id), eq(R.organizationId, ctx.organizationId)));
    await audit(tx, ctx, "duerp.risk_archive", "duerp_risk", r.id, { hazard: r.hazard, situation: r.situation }, null);
  });
}

/** Retirés du brouillon et encore récupérables : unités, puis risques dont l'unité est toujours là (C06-080). */
export async function removedFromDuerp(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "compliance.manage");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const units = await dbx
    .select({
      id: U.id,
      name: U.name,
      at: U.archivedAt,
      risks: sql<number>`(select count(*)::int from duerp_risks x where x.unit_id = duerp_units.id and x.archived_at = duerp_units.archived_at)`,
    })
    .from(U)
    .where(and(eq(U.organizationId, ctx.organizationId), eq(U.establishmentId, est.id), isNotNull(U.archivedAt)))
    .orderBy(desc(U.archivedAt))
    .limit(20);
  const risks = await dbx
    .select({ id: R.id, situation: R.situation, hazard: R.hazard, unit: U.name, at: R.archivedAt })
    .from(R)
    .innerJoin(U, eq(U.id, R.unitId))
    .where(
      and(
        eq(R.organizationId, ctx.organizationId),
        eq(R.establishmentId, est.id),
        isNotNull(R.archivedAt),
        isNull(U.archivedAt),
      ),
    )
    .orderBy(desc(R.archivedAt))
    .limit(20);
  return { units, risks };
}

/** Remet un risque retiré par erreur, avec son évaluation et son action. */
export async function restoreDuerpRisk(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "compliance.manage");
  if (!isUuid(id)) throw new PermissionDeniedError("establishment");
  return dbx.transaction(async (tx) => {
    const [r] = await tx
      .select({
        establishmentId: R.establishmentId,
        hazard: R.hazard,
        situation: R.situation,
        unitId: R.unitId,
        unitGone: U.archivedAt,
      })
      .from(R)
      .innerJoin(U, eq(U.id, R.unitId))
      .where(and(eq(R.id, id), eq(R.organizationId, ctx.organizationId)))
      .for("no key update", { of: U });
    if (!r) throw new ComplianceError("Risque introuvable.", { code: "introuvable" });
    await requireEstablishment(ctx, r.establishmentId, tx);
    if (r.unitGone) throw new ComplianceError("Remettez d'abord l'unité de travail de ce risque.");
    // Réécrit entre-temps : le remettre le ferait compter et évaluer deux fois (C06-305).
    const [twin] = await tx
      .select({ id: R.id })
      .from(R)
      .where(
        and(
          eq(R.unitId, r.unitId),
          eq(R.organizationId, ctx.organizationId),
          eq(R.hazard, r.hazard),
          eq(R.situation, r.situation),
          isNull(R.archivedAt),
          ne(R.id, id),
        ),
      )
      .limit(1);
    if (twin) throw new ComplianceError("Ce risque est déjà dans ce lieu de travail : complétez celui qui y est.");
    const [row] = await tx
      .update(R)
      .set({ archivedAt: null, updatedAt: new Date() })
      .where(and(eq(R.id, id), eq(R.organizationId, ctx.organizationId), isNotNull(R.archivedAt)))
      .returning({ id: R.id });
    if (row)
      await audit(tx, ctx, "duerp.risk_restore", "duerp_risk", id, null, { hazard: r.hazard, situation: r.situation });
  });
}

/** Remet une unité avec les risques partis en même temps ; un risque retiré avant elle reste retiré. */
export async function restoreDuerpUnit(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "compliance.manage");
  if (!isUuid(id)) throw new PermissionDeniedError("establishment");
  try {
    await dbx.transaction(async (tx) => {
      const [u] = await tx
        .select()
        .from(U)
        .where(and(eq(U.id, id), eq(U.organizationId, ctx.organizationId)))
        .for("no key update");
      if (!u) throw new ComplianceError("Unité de travail introuvable.", { code: "introuvable" });
      await requireEstablishment(ctx, u.establishmentId, tx);
      if (!u.archivedAt) return;
      const back = { archivedAt: null, updatedAt: new Date() };
      const risks = await tx
        .update(R)
        .set(back)
        .where(and(eq(R.unitId, u.id), eq(R.organizationId, ctx.organizationId), eq(R.archivedAt, u.archivedAt)))
        .returning({ id: R.id });
      await tx
        .update(U)
        .set(back)
        .where(and(eq(U.id, u.id), eq(U.organizationId, ctx.organizationId)));
      await audit(tx, ctx, "duerp.unit_restore", "duerp_unit", u.id, null, { name: u.name, risks: risks.length });
    });
  } catch (e) {
    if (uniqueName(e))
      throw new ComplianceError("Une autre unité porte déjà ce nom : renommez-la d'abord, puis remettez celle-ci.");
    throw e;
  }
}

/* ───────────── Versions publiées ───────────── */

export type DuerpSnapshot = {
  establishmentName: string;
  disclaimer: string;
  units: {
    name: string;
    description: string | null;
    headcount: number | null;
    risks: {
      hazard: string;
      situation: string;
      existingMeasures: string | null;
      gravity: number | null;
      probability: number | null;
      score: number | null;
      priority: string;
      plannedAction: string | null;
      actionOwner: string | null;
      actionDue: string | null;
      actionStatus: string | null;
      fromTemplate: boolean;
    }[];
  }[];
};

/** Publie le brouillon en version figée et numérotée. Exige au moins un risque et un motif de mise à jour. */
export async function publishDuerp(
  ctx: AccessContext,
  establishmentId: string,
  input: { note: string; authorName: string },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "compliance.manage");
  const note = input.note?.trim();
  if (!note)
    throw new ComplianceError(
      "Indiquez le motif de cette version (création, mise à jour annuelle, accident, nouvel équipement…).",
    );
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  return dbx.transaction(async (tx) => {
    // Verrou par établissement : deux publications simultanées ne prennent pas le même numéro.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`duerp:${est.id}`}))`);
    // Contenu lu après l'heure de publication (début de la transaction) : un risque modifié pendant ce temps par une autre
    // personne est dans la version, ou bien signalé « à publier ». Avant, il n'était ni l'un ni l'autre (C06-076).
    const d = await getDuerp(ctx, est.id, tx);
    if (!d.counts.risks) throw new ComplianceError("Le DUERP ne contient aucun risque : rien à publier.");
    const snapshot: DuerpSnapshot = {
      establishmentName: d.establishment.name,
      disclaimer: DUERP_DISCLAIMER,
      units: d.units.map((u) => ({
        name: u.name,
        description: u.description,
        headcount: u.headcount,
        risks: u.risks.map((r) => ({
          hazard: r.hazard,
          situation: r.situation,
          existingMeasures: r.existingMeasures,
          gravity: r.gravity,
          probability: r.probability,
          score: r.score,
          priority: r.priority,
          plannedAction: r.plannedAction,
          actionOwner: r.actionOwner,
          actionDue: r.actionDue,
          actionStatus: r.actionStatus,
          // Une fois évalué, le risque est celui de l'établissement, plus une proposition d'ALTAIR (C06-102).
          fromTemplate: r.fromTemplate && r.priority === "a_evaluer",
        })),
      })),
    };
    // Double appui : la même version, avec le même contenu, n'est figée qu'une fois (elle ne s'efface plus ensuite).
    const [deja] = await tx
      .select()
      .from(V)
      .where(
        and(
          eq(V.organizationId, ctx.organizationId),
          eq(V.establishmentId, d.establishment.id),
          eq(V.publishedBy, ctx.userId),
          eq(V.note, note.slice(0, 500)),
          eq(V.snapshot, snapshot),
          sql`${V.publishedAt} >= clock_timestamp() - make_interval(secs => ${DOUBLE_GESTE_SECONDES})`,
        ),
      )
      .limit(1);
    if (deja) return deja;
    const [{ max }] = (await tx
      .select({ max: sql<number>`coalesce(max(${V.versionNo}), 0)::int` })
      .from(V)
      .where(and(eq(V.organizationId, ctx.organizationId), eq(V.establishmentId, d.establishment.id)))) as [
      { max: number },
    ];
    const [row] = await tx
      .insert(V)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: d.establishment.id,
        versionNo: Number(max) + 1,
        note: note.slice(0, 500),
        snapshot,
        publishedBy: ctx.userId,
        publishedByName: (input.authorName || "Utilisateur").slice(0, 120),
      })
      .returning();
    await audit(tx, ctx, "duerp.publish", "duerp_version", row!.id, null, {
      versionNo: row!.versionNo,
      note: row!.note,
      risks: d.counts.risks,
      toEvaluate: d.counts.toEvaluate,
    });
    return row!;
  });
}

export async function getDuerpVersion(
  ctx: AccessContext,
  establishmentId: string,
  versionNo: number | "latest",
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "compliance.view");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const where = and(
    eq(V.organizationId, ctx.organizationId),
    eq(V.establishmentId, est.id),
    versionNo === "latest" ? undefined : eq(V.versionNo, versionNo),
  );
  const [row] = await dbx.select().from(V).where(where).orderBy(desc(V.versionNo)).limit(1);
  return row ?? null;
}

/**
 * Dernière version publiée pour le salarié connecté : le document unique est tenu à la disposition de l'équipe (art. R4121-4),
 * dans Mon espace. Jamais le brouillon ; rien pour une personne partie, qui le demande à la direction (C06-149).
 */
export async function myDuerpVersion(ctx: AccessContext, dbx: DB = defaultDb) {
  const me = await myEmployee(ctx, dbx);
  if (!me || me.archivedAt) return null;
  const [row] = await dbx
    .select()
    .from(V)
    .where(and(eq(V.organizationId, ctx.organizationId), eq(V.establishmentId, me.establishmentId)))
    .orderBy(desc(V.versionNo))
    .limit(1);
  return row ?? null;
}

/** PDF d'une version publiée (instantané figé : il ne change plus si le brouillon évolue). */
export async function duerpPdf(v: {
  versionNo: number;
  note: string;
  publishedAt: Date;
  publishedByName: string;
  snapshot: unknown;
}) {
  const s = v.snapshot as DuerpSnapshot;
  const date = v.publishedAt.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" });
  const blocks: Block[] = [
    { kind: "title", text: "Document unique d'évaluation des risques professionnels" },
    {
      kind: "subtitle",
      text: `${s.establishmentName} · version ${v.versionNo} publiée le ${date} par ${v.publishedByName}`,
    },
    { kind: "para", bold: true, text: s.disclaimer },
    { kind: "para", text: `Motif de cette version : ${v.note}` },
    { kind: "heading", text: "Méthode de cotation proposée par ALTAIR (à valider)" },
    {
      kind: "list",
      items: [
        `Gravité : ${GRAVITY.map((g, i) => `${i + 1} = ${g}`).join(" ; ")}`,
        `Probabilité : ${PROBABILITY.map((p, i) => `${i + 1} = ${p}`).join(" ; ")}`,
        "Priorité = gravité × probabilité : 1 à 3 faible, 4 à 8 moyenne, 9 à 16 élevée.",
      ],
    },
  ];
  for (const u of s.units) {
    blocks.push({
      kind: "heading",
      text: `Unité de travail : ${u.name}${u.headcount !== null ? ` (${u.headcount} personne${u.headcount > 1 ? "s" : ""} exposée${u.headcount > 1 ? "s" : ""})` : ""}`,
    });
    if (u.description) blocks.push({ kind: "para", text: u.description });
    blocks.push(
      u.risks.length
        ? {
            kind: "table",
            columns: [
              { label: "Danger et situation", width: 3 },
              { label: "Mesures existantes", width: 2.5 },
              { label: "G", width: 0.4 },
              { label: "P", width: 0.4 },
              { label: "Priorité", width: 1.1 },
              { label: "Action prévue", width: 3 },
            ],
            rows: u.risks.map((r) => [
              `${hazardLabel(r.hazard)} : ${r.situation}${r.fromTemplate ? " (proposé par le modèle)" : ""}`,
              r.existingMeasures ?? "À compléter",
              r.gravity ? String(r.gravity) : "-",
              r.probability ? String(r.probability) : "-",
              PRIORITY_LABEL[r.priority as keyof typeof PRIORITY_LABEL] ?? r.priority,
              r.plannedAction
                ? `${r.plannedAction}${r.actionOwner ? ` · ${r.actionOwner}` : ""}${r.actionDue ? ` · ${fr(r.actionDue)}` : ""} · ${actionStatusLabel(r.actionStatus)}`
                : "Aucune",
            ]),
          }
        : { kind: "para", text: "Aucun risque saisi pour cette unité." },
    );
  }
  blocks.push(
    { kind: "space", size: 16 },
    {
      kind: "signatures",
      left: ["L'employeur", "Nom, date et signature"],
      right: ["Avis du professionnel consulté", "Nom, qualité, date"],
    },
  );
  return renderPdf(blocks, {
    title: `DUERP ${s.establishmentName} v${v.versionNo}`,
    author: "ALTAIR",
    subject: "Document unique (modèle à valider)",
    footer: "ALTAIR · modèle à valider par un professionnel",
  });
}
