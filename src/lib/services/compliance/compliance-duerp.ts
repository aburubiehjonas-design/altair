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
import { and, eq, inArray, asc, sql, isNull, desc, gt, gte, max, or, ne, lte } from "drizzle-orm";
import { allFor } from "@/lib/db/concurrency";
import { type DB, schema, db as defaultDb } from "@/lib/db/pool";
import { type AccessContext, assertPermission, hasPermission } from "@/lib/auth/permissions";
import { riskPriority, actionLate, duerpState, duerpChanges } from "@/lib/compliance/duerp";
import { accidentStops } from "@/lib/services/compliance/accident-stops";
import { workChangesSince } from "@/lib/services/compliance/duerp-changements";
import { movedSince } from "@/lib/services/compliance/demenagement";
import { ComplianceError } from "@/lib/services/compliance/compliance";
import { addDays } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { requireEstablishment } from "@/lib/services/core/scope";
import {
  isUuid,
  V,
  audit,
  U,
  R,
  type DuerpSnapshot,
  daysBetween,
} from "@/lib/services/compliance/compliance-duerp-commun";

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
  if (!last) return { accident: null, moved: null, work: [], changes: null };
  const est = await requireEstablishment(ctx, d.establishment.id, dbx);
  const accident = hasPermission(ctx, "compliance.manage")
    ? await accidentSince(ctx.organizationId, est.id, last.publishedAt, today, dbx)
    : null;
  const moved = await movedSince(ctx.organizationId, est.id, last.publishedAt, dbx);
  const work = await workChangesSince(ctx.organizationId, est.id, last.publishedAt, today, dbx);
  if (d.state !== "a_publier") return { accident, moved, work, changes: null };
  const [v] = await dbx
    .select({ snapshot: V.snapshot })
    .from(V)
    .where(and(eq(V.id, last.id), eq(V.organizationId, ctx.organizationId), eq(V.establishmentId, est.id)));
  return { accident, moved, work, changes: v ? duerpChanges((v.snapshot as DuerpSnapshot).units, d.units) : null };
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
  const changed = last ? await workChangesSince(organizationId, establishmentId, last.at, today, dbx) : [];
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
    /** Travaux, nouvelle équipe ou machine depuis la version (C06-402 à C06-404). */
    changed,
    late: open.filter((x) => x.due! < today),
    soon: within ? open.filter((x) => x.due! >= today) : [],
    draft,
  };
}
