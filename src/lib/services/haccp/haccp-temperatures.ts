import { phraseTapee } from "@/lib/haccp/phrase-tapee";
import { ordreNom } from "@/lib/db/contient";
import { ouvreUnEcart } from "@/lib/db/ecarts-temperature";
import { serviceDayBetween, serviceDayOf, serviceDayIs, serviceDayStart } from "@/lib/db/service-day";
import { serviceDay } from "@/lib/haccp/service-time";
import { countsAsRound } from "@/lib/db/reading-rounds";
import { sql, and, eq, inArray, isNull, desc, asc, type SQL, gt, gte } from "drizzle-orm";
import { z } from "zod";
import { schema, type DB, db as defaultDb } from "@/lib/db/pool";
import { type AccessContext, assertPermission, hasPermission } from "@/lib/auth/permissions";
import {
  checkDeclaredTime,
  lateAlertNote,
  lateMinutes,
  LATE_ALERT_MINUTES,
  lateEntryText,
} from "@/lib/haccp/offline-time";
import { parseTemperature, TemperatureInputError, isConform, formatTemperature, formatRange } from "@/lib/haccp/rules";
import { type Period } from "@/lib/finance";
import { writeAudit } from "@/lib/services/core/audit";
import { activeAt, correctiveTextProblem, offlineCorrectiveText } from "@/lib/haccp/corrective-text";
import { requireEstablishment } from "@/lib/services/core/scope";
import { openCorrectiveActionTx } from "@/lib/services/haccp/haccp-corrective-commun";
import { closeForCancelledSourceTx } from "@/lib/services/haccp/haccp-corrective";
import { membersWith, reachedSomeone } from "@/lib/services/core/notification-commun";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { HaccpError } from "@/lib/haccp/errors";
import { pluriel } from "@/lib/format/pluriel";
import { motifSaisi } from "@/lib/format/motif";
import { optText, isUuid, MAX_LIGNES_PAR_ENVOI } from "@/lib/services/haccp/haccp-commun";
import { listEquipment } from "@/lib/services/haccp/haccp-materiel";

/**
 * Historique ouvert sur les jours de ces relevés (C16-303) : sans période, la page montre le mois en cours, et une alerte du 31
 * lue le 1er menait à une liste vide.
 */
const readingsHref = (establishmentId: string, readings: readonly { readAt: Date }[]) => {
  const days = readings.map((r) => serviceDay(r.readAt)).sort();
  return `/haccp/temperatures?e=${establishmentId}&from=${days[0]}&to=${days.at(-1)}`;
};

/* ──────────────── Relevés de température ──────────────── */

/** Auteur affiché d'un relevé : la personne, ou « Sonde … » pour une mesure transmise par une sonde (v0.136). */
const readingAuthor = sql<string>`coalesce(${schema.users.displayName}, 'Sonde « ' || regexp_replace(${schema.temperatureSensors.name}, '^sonde\\s+', '', 'i') || ' »')`;

export const readingsSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  entries: z
    .array(
      z.object({
        equipmentId: z.string().uuid("Équipement invalide"),
        temperature: z.string(),
        correctiveAction: optText(500),
        comment: optText(500),
        /** Identifiant créé par l'appareil (relevé saisi hors ligne) : un renvoi du même relevé n'est jamais compté deux fois. */
        clientRef: z.string().uuid("Relevé hors ligne invalide").optional().nullable(),
      }),
    )
    .max(MAX_LIGNES_PAR_ENVOI),
  /** Saisie hors ligne (v0.172) : heure réelle du relevé sur l'appareil (HX-02 : 12 h au plus, 72 h pour un responsable). */
  offline: z
    .object({
      readAt: z
        .string()
        .datetime({ offset: true, message: "Heure du relevé hors ligne incomplète : écrivez-la comme 14:30." }),
    })
    .optional()
    .nullable(),
});
export type ReadingsInput = z.input<typeof readingsSchema>;
/**
 * Tournée des équipements : enregistre les températures saisies (lignes vides ignorées). L'heure est celle de
 * l'enregistrement, sauf pour une tournée saisie hors ligne (heure de l'appareil, marquée « hors ligne »). HX-02 : l'heure
 * de réception (serveur, `created_at`) est gardée à côté ; un écart de plus d'1 h prévient les responsables HACCP.
 */
export async function recordTemperatures(
  ctx: AccessContext,
  input: ReadingsInput,
  dbx: DB = defaultDb,
  now: Date = new Date(),
) {
  assertPermission(ctx, "haccp.record");
  const data = readingsSchema.parse(input);
  await requireEstablishment(ctx, data.establishmentId, dbx);
  let readAt: Date | null = null;
  if (data.offline) {
    try {
      readAt = checkDeclaredTime(new Date(data.offline.readAt), now, hasPermission(ctx, "haccp.manage"));
    } catch (e) {
      throw new HaccpError(
        (e as Error).message
          .replace("Heure dans le futur", "Heure du relevé dans le futur")
          .replace("Saisie hors ligne trop ancienne", "Relevé hors ligne trop ancien")
          .replace("refaites-la", "il n'est pas enregistré, refaites le relevé"),
      );
    }
    if (data.entries.some((e) => e.temperature.trim() !== "" && !e.clientRef))
      throw new HaccpError("Relevé hors ligne invalide : rouvrez la page.");
  }
  let filled = data.entries.filter((e) => e.temperature.trim() !== "");
  const refs = filled.map((e) => e.clientRef).filter((r): r is string => !!r);
  /** Relevés du renvoi déjà reçus hors plage : la réponse perdue n'a pas pu le dire. */
  let knownBad = 0;
  if (refs.length) {
    // Renvoi d'un relevé déjà reçu (réseau coupé pendant la réponse) : ignoré, jamais en double.
    const known = await dbx
      .select({ ref: schema.temperatureReadings.clientRef, conform: schema.temperatureReadings.conform })
      .from(schema.temperatureReadings)
      .where(
        and(
          eq(schema.temperatureReadings.organizationId, ctx.organizationId),
          inArray(schema.temperatureReadings.clientRef, refs),
        ),
      );
    const seen = new Set(known.map((k) => k.ref));
    knownBad = known.filter((k) => !k.conform).length;
    filled = filled.filter((e) => !e.clientRef || !seen.has(e.clientRef));
    if (!filled.length) return { count: 0, nonConform: 0, duplicates: refs.length, knownBad };
  }
  if (!filled.length) throw new HaccpError("Saisissez au moins une température.");
  if (new Set(filled.map((e) => e.equipmentId)).size !== filled.length)
    throw new HaccpError("Un équipement apparaît deux fois.");
  const eqs = await dbx
    .select()
    .from(schema.equipment)
    .where(
      and(
        eq(schema.equipment.organizationId, ctx.organizationId),
        inArray(
          schema.equipment.id,
          filled.map((e) => e.equipmentId),
        ),
      ),
    );
  const byId = new Map(eqs.map((e) => [e.id, e]));
  // C01-088 : tournée faite sans réseau. Un seul équipement retiré entre-temps faisait refuser les vingt relevés. Les bons
  // sont enregistrés, les autres restent sur l'appareil avec leur motif.
  const refused: { clientRef: string; reason: string }[] = [];
  if (readAt) {
    filled = filled.filter((e) => {
      const q = byId.get(e.equipmentId);
      let reason: string | null = null;
      if (!q || q.establishmentId !== data.establishmentId || !activeAt(q.archivedAt, readAt))
        reason = `« ${q?.establishmentId === data.establishmentId ? q.name : "Équipement"} » n'est plus suivi`;
      else
        try {
          parseTemperature(e.temperature);
        } catch (err) {
          reason = `${q.name} : ${(err as TemperatureInputError).message}`;
        }
      if (reason) refused.push({ clientRef: e.clientRef!, reason });
      return !reason;
    });
    if (!filled.length) throw new HaccpError(`${refused[0]!.reason}.`, { code: "introuvable" });
  } else {
    // Tour 23 de l'appli HACCP : pareil avec du réseau. Un équipement retiré du suivi pendant la tournée est écarté et nommé ;
    // celui d'un autre établissement reste refusé plus bas.
    filled = filled.filter((e) => {
      const q = byId.get(e.equipmentId);
      const retire = !!q && q.establishmentId === data.establishmentId && !activeAt(q.archivedAt, null);
      if (retire) refused.push({ clientRef: e.clientRef ?? "", reason: `« ${q.name} » n'est plus suivi` });
      return !retire;
    });
    if (!filled.length)
      throw new HaccpError(`${refused.map((r) => r.reason).join(", ")} : aucun relevé à enregistrer.`, {
        code: "introuvable",
      });
  }
  const rows = filled.map((e) => {
    const q = byId.get(e.equipmentId);
    if (!q || q.establishmentId !== data.establishmentId || !activeAt(q.archivedAt, readAt))
      throw new HaccpError("Un équipement est introuvable ou archivé : rouvrez la page.", { code: "introuvable" });
    let t: string;
    try {
      t = parseTemperature(e.temperature);
    } catch (err) {
      throw new HaccpError(`${q.name} : ${(err as TemperatureInputError).message}`);
    }
    const conform = isConform(t, q.tempMin, q.tempMax);
    if (!conform && !readAt && !e.correctiveAction)
      throw new HaccpError(
        `${q.name} : température hors plage, indiquez l'action corrective (ex. porte fermée, produits déplacés, technicien appelé).`,
      );
    // HX-01 : « ok », « rien » ou « vu » ne disent pas ce qui a été fait.
    if (!conform && !readAt && correctiveTextProblem(e.correctiveAction))
      throw new HaccpError(`${q.name} : ${correctiveTextProblem(e.correctiveAction)}`);
    return {
      organizationId: ctx.organizationId,
      establishmentId: data.establishmentId,
      equipmentId: q.id,
      temperature: t,
      tempMin: q.tempMin,
      tempMax: q.tempMax,
      conform,
      correctiveAction: conform ? null : readAt ? offlineCorrectiveText(e.correctiveAction) : e.correctiveAction,
      comment: e.comment,
      recordedBy: ctx.userId,
      clientRef: e.clientRef ?? null,
      // HX-02 : hors ligne, l'heure de réception (serveur) est gardée à côté de l'heure déclarée par l'appareil.
      ...(readAt ? { readAt, enteredOffline: true, createdAt: now } : {}),
    };
  });
  return dbx.transaction(async (tx) => {
    const inserted = await tx.insert(schema.temperatureReadings).values(rows).onConflictDoNothing().returning();
    for (const r of inserted)
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "temperature.record",
        entityType: "temperature_reading",
        entityId: r.id,
        after: r,
      });
    // Hors plage : une action corrective suivie est ouverte (à clôturer après retour en plage) et les responsables HACCP sont prévenus.
    const bad = inserted.filter((r) => !r.conform);
    let told: boolean | undefined;
    if (bad.length) {
      // Tour 8 HACCP (v0.863) : « −20,0 °C hors plage (≤ −18 °C) » et non « -20.0 °C hors plage (… à −18.0 °C) » dans
      // la cloche, l'e-mail et le registre des actions correctives.
      const who = await membersWith(tx, ctx.organizationId, "haccp.manage", data.establishmentId, ctx.userId);
      for (const r of bad) {
        const q = byId.get(r.equipmentId)!;
        await openCorrectiveActionTx(tx, {
          organizationId: ctx.organizationId,
          establishmentId: data.establishmentId,
          source: "releve_hors_plage",
          sourceId: r.id,
          dedupKey: `releve:${r.id}`,
          title: `${q.name} : ${formatTemperature(r.temperature)} hors plage (${formatRange(r.tempMin, r.tempMax)})`,
          detail: `Action immédiate indiquée : ${phraseTapee(r.correctiveAction ?? "—")} À clôturer après un relevé revenu dans la plage ; si l'appareil est en panne, signalez-le.`,
          detectedAt: r.readAt,
          createdBy: ctx.userId,
        });
      }
      // Une notification par relevé, pas une par équipement : cinq frigos hors plage envoyaient cinq e-mails et cinq
      // sonneries à chaque responsable.
      const line = (r: (typeof bad)[number]) =>
        `${byId.get(r.equipmentId)!.name} : ${formatTemperature(r.temperature)}`;
      const one = bad.length === 1 ? bad[0]! : null;
      // Reçu longtemps après la mesure (C16-325) : l'heure est dite, et si l'appareil est revenu dans sa plage depuis.
      const note = lateAlertNote(bad[0]!.readAt, bad[0]!.createdAt);
      const since = note ? await backInRange(tx, bad) : 0;
      const when = note
        ? `${note}.${since === bad.length ? " Revenu dans la plage depuis." : since ? ` ${since} sur ${bad.length} revenus dans la plage depuis.` : ""} `
        : "";
      const r = await dispatchNotification(tx, ctx.organizationId, who, {
        category: "hygiene",
        kind: "temperature_hors_plage",
        title: one ? `${line(one)} hors plage` : `${bad.length} équipements hors plage`,
        body: one
          ? `${when}Action indiquée : ${one.correctiveAction ?? "—"}`
          : when +
            [...bad.slice(0, 5).map(line), ...(bad.length > 5 ? [`et ${pluriel(bad.length - 5, "autre")}`] : [])].join(
              " · ",
            ),
        href: readingsHref(data.establishmentId, bad),
      });
      told = reachedSomeone(r);
    }
    // HX-02 : relevé antidaté de plus d'1 h (envoyé longtemps après l'heure indiquée) : les responsables HACCP sont prévenus.
    // Hors plage : son alerte dit déjà le retard, une seconde pour le même relevé ne dirait rien de plus (C16-325).
    const late = inserted.filter((r) => r.conform && lateMinutes(r.readAt, r.createdAt) > LATE_ALERT_MINUTES);
    if (late.length) {
      const who = await membersWith(tx, ctx.organizationId, "haccp.manage", data.establishmentId, ctx.userId);
      await dispatchNotification(tx, ctx.organizationId, who, {
        category: "hygiene",
        kind: "releve_saisi_en_retard",
        title: `${pluriel(late.length, "relevé saisi")} en retard`,
        // Tous nommés : seul le premier l'était, les autres se découvraient en ouvrant la page.
        body: `${late.map((r) => byId.get(r.equipmentId)?.name ?? "Équipement").join(", ")} : ${(lateEntryText(late[0]!.readAt, late[0]!.createdAt) ?? "saisi en retard").replace(/^saisi en retard : /, "")}`,
        href: readingsHref(data.establishmentId, late),
      });
    }
    const duplicates = rows.length - inserted.length + (refs.length - filled.filter((e) => e.clientRef).length);
    return {
      count: inserted.length,
      nonConform: inserted.filter((r) => !r.conform).length,
      ...(told === undefined ? {} : { told }),
      ...(duplicates ? { duplicates } : {}),
      ...(knownBad ? { knownBad } : {}),
      ...(refused.length ? { refused } : {}),
    };
  });
}

/** Nombre de ces relevés suivis, depuis, d'un relevé conforme du même équipement. */
async function backInRange(
  tx: Parameters<Parameters<DB["transaction"]>[0]>[0],
  bad: readonly { equipmentId: string; readAt: Date }[],
): Promise<number> {
  const R = schema.temperatureReadings;
  let n = 0;
  for (const r of bad) {
    const [last] = await tx
      .select({ conform: R.conform })
      .from(R)
      .where(and(eq(R.equipmentId, r.equipmentId), isNull(R.cancelledAt), gt(R.readAt, r.readAt)))
      .orderBy(desc(R.readAt))
      .limit(1);
    if (last?.conform) n++;
  }
  return n;
}

export async function cancelReading(ctx: AccessContext, id: string, reason: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.manage");
  const why = motifSaisi(reason);
  if (why.length < 3) throw new HaccpError("Indiquez le motif de l'annulation.");
  if (!isUuid(id)) throw new HaccpError("Relevé introuvable.", { code: "introuvable" });
  const [r] = await dbx
    .select()
    .from(schema.temperatureReadings)
    .where(
      and(eq(schema.temperatureReadings.id, id), eq(schema.temperatureReadings.organizationId, ctx.organizationId)),
    );
  if (!r) throw new HaccpError("Relevé introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, r.establishmentId, dbx);
  if (r.cancelledAt) throw new HaccpError("Ce relevé est déjà annulé.");
  await dbx.transaction(async (tx) => {
    const [row] = await tx
      .update(schema.temperatureReadings)
      .set({ cancelledAt: new Date(), cancelledBy: ctx.userId, cancelReason: why.slice(0, 300) })
      .where(and(eq(schema.temperatureReadings.id, id), isNull(schema.temperatureReadings.cancelledAt)))
      .returning();
    if (!row) throw new HaccpError("Ce relevé est déjà annulé.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "temperature.cancel",
      entityType: "temperature_reading",
      entityId: id,
      before: r,
      after: row,
    });
    await closeForCancelledSourceTx(tx, ctx, { source: "releve_hors_plage", sourceIds: [id], why });
  });
}

type ReadingFilter = {
  equipmentId?: string | null;
  /** Seulement ces équipements (recherche par nom de l'Historique). */
  equipmentIds?: string[];
  nonConformOnly?: boolean;
  sensorExceptionsOnly?: boolean;
};
const readingsWhere = (ctx: AccessContext, establishmentIds: string[], period: Period, opts: ReadingFilter) => {
  const r = schema.temperatureReadings;
  return and(
    eq(r.organizationId, ctx.organizationId),
    inArray(r.establishmentId, establishmentIds),
    serviceDayBetween(r.readAt, period.from, period.to),
    opts.equipmentId && isUuid(opts.equipmentId) ? eq(r.equipmentId, opts.equipmentId) : undefined,
    opts.equipmentIds ? inArray(r.equipmentId, opts.equipmentIds) : undefined,
    opts.nonConformOnly ? eq(r.conform, false) : undefined,
    // HACCP-07 : relevés de sonde conformes résumés à part (`sensorReadingsByDay`), seuls les manuels et les écarts ici.
    opts.sensorExceptionsOnly
      ? sql`(${r.sensorId} IS NULL OR NOT ${r.conform} OR ${r.cancelledAt} IS NOT NULL OR ${r.correctiveAction} IS NOT NULL)`
      : undefined,
  );
};

export async function listReadings(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  opts: ReadingFilter & { limit?: number; offset?: number } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.view");
  if (!establishmentIds.length) return [];
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const r = schema.temperatureReadings;
  // L'identifiant départage deux relevés de la même seconde : sinon une ligne pouvait paraître sur deux pages.
  const ordre = [desc(r.readAt), asc(schema.equipment.position), asc(r.id)] as const;
  // Une page de la liste : ses lignes d'abord, leurs noms ensuite. Le nom de l'auteur était cherché, et son accès contrôlé,
  // pour chaque relevé du mois, afin d'en montrer 100 (C10-146). Deux requêtes à part (C12-338) : en une seule, la base
  // pouvait relire tout l'historique du restaurant et refaire la page pour chacun de ses relevés (89 ms au lieu de 2).
  let page = readingsWhere(ctx, establishmentIds, period, opts);
  if (opts.limit !== undefined) {
    const ids = await dbx
      .select({ id: r.id })
      .from(r)
      .innerJoin(schema.equipment, eq(schema.equipment.id, r.equipmentId))
      .where(page)
      .orderBy(...ordre)
      .limit(opts.limit)
      .offset(opts.offset ?? 0);
    if (!ids.length) return [];
    const montrees = ids.map((x) => x.id);
    page = and(eq(r.organizationId, ctx.organizationId), inArray(r.id, montrees));
  }
  return dbx
    .select({
      reading: r,
      equipmentName: schema.equipment.name,
      equipmentKind: schema.equipment.kind,
      establishmentName: schema.establishments.name,
      by: readingAuthor,
    })
    .from(r)
    .innerJoin(schema.equipment, eq(schema.equipment.id, r.equipmentId))
    .innerJoin(schema.establishments, eq(schema.establishments.id, r.establishmentId))
    .leftJoin(schema.users, eq(schema.users.id, r.recordedBy))
    .leftJoin(schema.temperatureSensors, eq(schema.temperatureSensors.id, r.sensorId))
    .where(page)
    .orderBy(...ordre)
    .limit(opts.limit ?? 5000)
    .offset(opts.limit === undefined ? (opts.offset ?? 0) : 0);
}

/**
 * C01-068 : comptes d'une période sans lire les lignes. Avec des sondes (un relevé tous les quarts d'heure et par équipement),
 * les pages s'arrêtaient aux 5 000 derniers relevés et annonçaient ce nombre comme un total.
 */
export async function readingCounts(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  opts: ReadingFilter = {},
  dbx: DB = defaultDb,
): Promise<{ total: number; nonConform: number; ecarts: number; cancelled: number }> {
  assertPermission(ctx, "haccp.view");
  if (!establishmentIds.length) return { total: 0, nonConform: 0, ecarts: 0, cancelled: 0 };
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const r = schema.temperatureReadings;
  const [n] = await dbx
    .select({
      total: sql<number>`count(*)::int`,
      nonConform: sql<number>`(count(*) FILTER (WHERE ${r.cancelledAt} IS NULL AND NOT ${r.conform}))::int`,
      // Une panne suivie par une sonde : une mesure toutes les cinq minutes, un seul écart.
      ecarts: sql<number>`(count(*) FILTER (WHERE ${r.cancelledAt} IS NULL AND ${ouvreUnEcart(serviceDayStart(period.from))}))::int`,
      cancelled: sql<number>`(count(*) FILTER (WHERE ${r.cancelledAt} IS NOT NULL))::int`,
    })
    .from(r)
    .where(readingsWhere(ctx, establishmentIds, period, opts));
  return n!;
}

/**
 * Relevés de sonde conformes, résumés par jour et par équipement (HACCP-07) : nombre, minimum, maximum. Les relevés hors
 * plage, annulés ou avec une action restent détaillés (`listReadings` avec `sensorExceptionsOnly`).
 */
export async function sensorReadingsByDay(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.view");
  if (!establishmentIds.length) return [];
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const r = schema.temperatureReadings;
  const day = sql<string>`${serviceDayOf(r.readAt)}::text`;
  return dbx
    .select({
      day,
      equipmentName: schema.equipment.name,
      n: sql<number>`count(*)::int`,
      min: sql<string>`min(${r.temperature})::text`,
      max: sql<string>`max(${r.temperature})::text`,
    })
    .from(r)
    .innerJoin(schema.equipment, eq(schema.equipment.id, r.equipmentId))
    .where(
      and(
        eq(r.organizationId, ctx.organizationId),
        inArray(r.establishmentId, establishmentIds),
        serviceDayBetween(r.readAt, period.from, period.to),
        sql`${r.sensorId} IS NOT NULL AND ${r.conform} AND ${r.cancelledAt} IS NULL AND ${r.correctiveAction} IS NULL`,
      ),
    )
    .groupBy(day, schema.equipment.name, schema.equipment.position)
    .orderBy(day, asc(schema.equipment.position), schema.equipment.name);
}

/**
 * Relevés non annulés d'une période, résumés par équipement : nombre, plus basse, plus haute, hors limites, et nombre au-dessus
 * de `seuil`. Compté par la base (C12-112) : avec des sondes, les 5 000 derniers relevés ne couvraient que quelques jours.
 */
export async function readingsByEquipment(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  opts: { seuil?: string | null } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.view");
  if (!establishmentIds.length) return [];
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const r = schema.temperatureReadings,
    Q = schema.equipment,
    E = schema.establishments;
  return dbx
    .select({
      equipmentId: Q.id,
      equipmentName: Q.name,
      establishmentName: E.name,
      n: sql<number>`count(*)::int`,
      min: sql<string>`min(${r.temperature})::text`,
      max: sql<string>`max(${r.temperature})::text`,
      // Dernière fois où la plus haute température a été relevée.
      maxAt: sql<string>`(array_agg(${r.readAt} ORDER BY ${r.temperature} DESC, ${r.readAt} DESC))[1]::text`,
      minAt: sql<string>`(array_agg(${r.readAt} ORDER BY ${r.temperature} ASC, ${r.readAt} DESC))[1]::text`,
      nonConform: sql<number>`(count(*) FILTER (WHERE NOT ${r.conform}))::int`,
      // Dernier relevé hors limites (null : aucun).
      lastBad: sql<
        string | null
      >`((array_agg(${r.temperature} ORDER BY ${r.readAt} DESC) FILTER (WHERE NOT ${r.conform}))[1])::text`,
      lastBadAt: sql<string | null>`(max(${r.readAt}) FILTER (WHERE NOT ${r.conform}))::text`,
      above: sql<number>`${opts.seuil ? sql`(count(*) FILTER (WHERE ${r.temperature} > ${opts.seuil}::numeric))::int` : sql`0`}`,
    })
    .from(r)
    .innerJoin(Q, eq(Q.id, r.equipmentId))
    .innerJoin(E, eq(E.id, r.establishmentId))
    .where(and(readingsWhere(ctx, establishmentIds, period, {}), isNull(r.cancelledAt)))
    .groupBy(Q.id, E.id)
    .orderBy(ordreNom(E.name), asc(Q.position), ordreNom(Q.name));
}

export type RoundItem = {
  equipment: typeof schema.equipment.$inferSelect;
  todayCount: number;
  expected: number;
  last: { temperature: string; readAt: Date; conform: boolean; by: string } | null;
};

/** Tournée du jour (journée de service, 4 h à 4 h) : équipements suivis, relevés faits aujourd'hui et dernier relevé. */
export async function todayRound(
  ctx: AccessContext,
  establishmentId: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
): Promise<RoundItem[]> {
  assertPermission(ctx, "haccp.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const eqs = (await listEquipment(ctx, [establishmentId], {}, dbx)).filter((e) => e.tempTracked);
  if (!eqs.length) return [];
  const r = schema.temperatureReadings;
  const today = serviceDay(now);
  const counts = await dbx
    .select({ id: r.equipmentId, n: sql<number>`count(*)::int` })
    .from(r)
    .where(
      and(
        eq(r.organizationId, ctx.organizationId),
        eq(r.establishmentId, establishmentId),
        isNull(r.cancelledAt),
        serviceDayIs(r.readAt, today),
        countsAsRound(r),
      ),
    )
    .groupBy(r.equipmentId);
  // Dernier relevé par équipement (PERF-09) : la fenêtre des dernières 24 h suffit presque toujours, seuls les équipements
  // sans relevé récent sont cherchés plus loin. Même résultat que de chercher tout de suite dans tout l'historique : avec le
  // filtre d'isolation, la base relisait alors tous les relevés de chaque équipement (audit vitesse 360°, tour 29).
  const mine = and(
    eq(r.organizationId, ctx.organizationId),
    eq(r.establishmentId, establishmentId),
    isNull(r.cancelledAt),
  );
  const lastOf = (ids: string[], when: SQL | undefined) =>
    dbx
      .selectDistinctOn([r.equipmentId], { id: r.id, equipmentId: r.equipmentId })
      .from(r)
      .where(and(mine, inArray(r.equipmentId, ids), when))
      .orderBy(r.equipmentId, desc(r.readAt));
  const eqIds = eqs.map((e) => e.id);
  const recent = await lastOf(eqIds, gte(r.readAt, new Date(now.getTime() - 86_400_000)));
  const missing = eqIds.filter((id) => !recent.some((x) => x.equipmentId === id));
  const lastIds = [...recent, ...(missing.length ? await lastOf(missing, undefined) : [])].map((x) => x.id);
  const last = !lastIds.length
    ? []
    : await dbx
        .select({
          id: r.equipmentId,
          temperature: r.temperature,
          readAt: r.readAt,
          conform: r.conform,
          by: readingAuthor,
        })
        .from(r)
        .leftJoin(schema.users, eq(schema.users.id, r.recordedBy))
        .leftJoin(schema.temperatureSensors, eq(schema.temperatureSensors.id, r.sensorId))
        .where(inArray(r.id, lastIds));
  const c = new Map(counts.map((x) => [x.id, Number(x.n)]));
  const l = new Map(last.map((x) => [x.id, x]));
  return eqs.map((e) => {
    const x = l.get(e.id);
    return {
      equipment: e,
      todayCount: c.get(e.id) ?? 0,
      expected: e.readingsPerDay,
      last: x ? { temperature: x.temperature, readAt: x.readAt, conform: x.conform, by: x.by } : null,
    };
  });
}
