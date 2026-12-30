/**
 * HACCP : refroidissement rapide tracé (v0.325).
 * - Méthodes par établissement (cellule, bain glacé, paliers…) avec volume conseillé, T° cible (≤ 10 °C), délai (≤ 2 h), rappel de mesure.
 * - Un refroidissement = une ligne de product_temperatures (kind « refroidissement ») + ses points intermédiaires
 *   (product_temperature_points, ajout seul, annulation motivée). Heures posées par le serveur, auteur de chaque point.
 * - À la fin, le serveur calcule la sortie de zone de danger (première mesure sous la cible) et la conformité ; un écart exige
 *   l'action corrective (contrainte en base).
 */
import { typedNumber } from "@/lib/format/nombre-saisi";
import { serviceDayBetween } from "@/lib/db/service-day";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { HaccpError } from "@/lib/haccp/errors";
import { correctiveTextProblem, offlineCorrectiveText } from "@/lib/haccp/corrective-text";
import { refuserHomonyme } from "@/lib/services/haccp/haccp-homonymes";
import { openRecordedNcTx } from "@/lib/services/haccp/haccp-corrective";
import { reopenRunningLate, settleRunningLate, underTargetInTime } from "@/lib/services/haccp/haccp-suivis-retard";
import { formatTemperature, parseTemperature } from "@/lib/haccp/rules";
import {
  COOLING_LIMIT,
  COOLING_METHODS,
  analyseCooling,
  coolingMethodLabel,
  validateCoolingSettings,
  type CoolingMethodKind,
  type CurvePoint,
} from "@/lib/haccp/cooling";
import { toDecimal, type Period } from "@/lib/finance";
import { writeAudit } from "@/lib/services/core/audit";
import { offlineTime, type OfflineMark } from "@/lib/haccp/offline-time";
import { requireEstablishment } from "@/lib/services/core/scope";
import { motifSaisi } from "@/lib/format/motif";
import { aMoment } from "@/lib/format/date-heure";

const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => v || null);
const temp = (raw: string) => {
  try {
    return parseTemperature(raw);
  } catch (e) {
    throw new HaccpError((e as Error).message);
  }
};
const M = schema.coolingMethods,
  P = schema.productTemperatures,
  PT = schema.productTemperaturePoints;
const methodCodes = COOLING_METHODS.map((m) => m.code) as [CoolingMethodKind, ...CoolingMethodKind[]];

/** Quantité en kg (« 4,5 », « 12 ») : chaîne décimale positive, jamais de flottant. */
function parseKg(raw: string | null | undefined): string | null {
  const saisie = (raw ?? "").trim();
  const v = typedNumber(saisie.length > 60 ? saisie : saisie.replace(/\s*kg$/i, ""), "");
  if (!v) return null;
  if (!/^\d{1,5}(\.\d{1,2})?$/.test(v)) throw new HaccpError(`Quantité illisible : « ${raw} » (en kg, ex. 4,5).`);
  const d = toDecimal(v);
  if (d.lte(0)) throw new HaccpError("La quantité doit être positive.");
  return d.toFixed(2);
}
const optInt = (raw: string | number | null | undefined) => {
  if (raw === null || raw === undefined || raw === "") return null;
  const n = Number(raw);
  if (!Number.isInteger(n)) throw new HaccpError("Nombre de minutes invalide.");
  return n;
};

/* ──────────────── Méthodes (réglages) ──────────────── */

export const coolingMethodSchema = z.object({
  id: z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => v === null || isUuid(v), "Méthode introuvable"),
  establishmentId: z.string().uuid("Établissement obligatoire"),
  name: z.string().trim().min(2, "Nom obligatoire (ex. Cellule cuisine, Bain glacé plonge)").max(80),
  method: z.enum(methodCodes, { message: "Type de méthode invalide" }),
  equipmentId: z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => v === null || isUuid(v), "Équipement invalide"),
  maxQuantityKg: z.string().optional().nullable(),
  container: optText(80),
  targetTemp: z.string().optional().nullable(),
  maxMinutes: z.union([z.string(), z.number()]).optional().nullable(),
  checkEveryMinutes: z.union([z.string(), z.number()]).optional().nullable(),
  steps: optText(600),
});

export async function listCoolingMethods(
  ctx: AccessContext,
  establishmentId: string,
  opts: { includeArchived?: boolean } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  // Deux méthodes du même nom : la plus ancienne d'abord, sinon un plan signé passait « à revalider » (C12-370).
  return dbx
    .select({ method: M, equipmentName: schema.equipment.name })
    .from(M)
    .leftJoin(schema.equipment, eq(schema.equipment.id, M.equipmentId))
    .where(
      and(
        eq(M.organizationId, ctx.organizationId),
        eq(M.establishmentId, establishmentId),
        opts.includeArchived ? undefined : isNull(M.archivedAt),
      ),
    )
    .orderBy(asc(M.position), asc(M.name), asc(M.createdAt), asc(M.id));
}

/** Crée ou modifie une méthode (réglage, pas un registre : modifiable, chaque changement est tracé). */
export async function saveCoolingMethod(
  ctx: AccessContext,
  input: z.input<typeof coolingMethodSchema>,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.manage");
  const d = coolingMethodSchema.parse(input);
  await requireEstablishment(ctx, d.establishmentId, dbx);
  const target = d.targetTemp?.trim() ? temp(d.targetTemp) : COOLING_LIMIT.targetTemp;
  const maxMinutes = optInt(d.maxMinutes) ?? COOLING_LIMIT.maxMinutes;
  const every = optInt(d.checkEveryMinutes);
  const bad = validateCoolingSettings(target, maxMinutes, every);
  if (bad) throw new HaccpError(bad);
  if (d.equipmentId) {
    const [e] = await dbx
      .select({ id: schema.equipment.id })
      .from(schema.equipment)
      .where(
        and(
          eq(schema.equipment.id, d.equipmentId),
          eq(schema.equipment.organizationId, ctx.organizationId),
          eq(schema.equipment.establishmentId, d.establishmentId),
        ),
      );
    if (!e) throw new HaccpError("Équipement introuvable dans cet établissement.", { code: "introuvable" });
  }
  const values = {
    name: d.name,
    method: d.method,
    equipmentId: d.equipmentId,
    maxQuantityKg: parseKg(d.maxQuantityKg),
    container: d.container,
    targetTemp: target,
    maxMinutes,
    checkEveryMinutes: every,
    steps: d.steps,
  };
  return dbx.transaction(async (tx) => {
    if (d.id) {
      const [before] = await tx
        .select()
        .from(M)
        .where(and(eq(M.id, d.id), eq(M.organizationId, ctx.organizationId), eq(M.establishmentId, d.establishmentId)));
      if (!before) throw new HaccpError("Méthode introuvable.", { code: "introuvable" });
      if (before.archivedAt)
        throw new HaccpError("Cette méthode a été retirée de la liste : remettez-la avant de la modifier.");
      const [row] = await tx.update(M).set(values).where(eq(M.id, d.id)).returning();
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "cooling_method.update",
        entityType: "cooling_method",
        entityId: d.id,
        before,
        after: row,
      });
      return row!;
    }
    const [row] = await tx
      .insert(M)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: d.establishmentId,
        ...values,
        createdBy: ctx.userId,
      })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "cooling_method.create",
      entityType: "cooling_method",
      entityId: row!.id,
      after: row,
    });
    return row!;
  });
}

export async function archiveCoolingMethod(ctx: AccessContext, id: string, archived: boolean, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.manage");
  if (!isUuid(id)) throw new HaccpError("Méthode introuvable.", { code: "introuvable" });
  const [before] = await dbx
    .select()
    .from(M)
    .where(and(eq(M.id, id), eq(M.organizationId, ctx.organizationId)));
  if (!before) throw new HaccpError("Méthode introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, before.establishmentId, dbx);
  if (!!before.archivedAt === archived) return;
  if (!archived)
    await refuserHomonyme(
      ctx,
      { quoi: "methode", establishmentId: before.establishmentId, name: before.name },
      dbx,
      true,
    );
  await dbx.transaction(async (tx) => {
    const [row] = await tx
      .update(M)
      .set({ archivedAt: archived ? new Date() : null })
      .where(eq(M.id, id))
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: archived ? "cooling_method.archive" : "cooling_method.restore",
      entityType: "cooling_method",
      entityId: id,
      before,
      after: row,
    });
  });
}

/* ──────────────── Refroidissements ──────────────── */

export const coolingStartSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  productLabel: z.string().trim().min(1, "Produit obligatoire").max(160),
  methodId: z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => v === null || isUuid(v), "Méthode introuvable"),
  /** Sans méthode réglée : le type choisi sur l'écran (cellule, bain glacé, paliers, autre). */
  method: z.enum(methodCodes).optional().nullable(),
  quantityKg: z.string().optional().nullable(),
  container: optText(80),
  temperature: z.string(),
  comment: optText(500),
});

/** Démarre un refroidissement : mesure de départ (heure serveur), méthode et quantité, seuils figés pour ce refroidissement. */
export async function startCooling(ctx: AccessContext, input: z.input<typeof coolingStartSchema>, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.record");
  const d = coolingStartSchema.parse(input);
  await requireEstablishment(ctx, d.establishmentId, dbx);
  const t = temp(d.temperature);
  let m: typeof M.$inferSelect | undefined;
  if (d.methodId) {
    [m] = await dbx
      .select()
      .from(M)
      .where(
        and(
          eq(M.id, d.methodId),
          eq(M.organizationId, ctx.organizationId),
          eq(M.establishmentId, d.establishmentId),
          isNull(M.archivedAt),
        ),
      );
    if (!m) throw new HaccpError("Méthode introuvable ou archivée.", { code: "introuvable" });
  }
  const cible = m?.targetTemp ?? COOLING_LIMIT.targetTemp;
  // C01-498 : « 7 » tapé pour « 70 » ouvrait un refroidissement déjà fini, conforme en 0 minute au registre.
  if (toDecimal(t).lt(toDecimal(cible)))
    throw new HaccpError(
      `${formatTemperature(t)} au départ : le plat est déjà sous ${formatTemperature(cible)}, il n'y a rien à refroidir. Vérifiez la température tapée.`,
    );
  const kind = m?.method ?? d.method ?? null;
  const qty = parseKg(d.quantityKg);
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .insert(P)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: d.establishmentId,
        kind: "refroidissement",
        productLabel: d.productLabel,
        startTemp: t,
        status: "en_cours",
        coolingMethodId: m?.id ?? null,
        coolingMethod: kind,
        coolingMethodName: m?.name ?? (kind ? coolingMethodLabel(kind) : null),
        quantityKg: qty,
        container: d.container ?? m?.container ?? null,
        targetTemp: cible,
        maxMinutes: m?.maxMinutes ?? COOLING_LIMIT.maxMinutes,
        comment: d.comment,
        recordedBy: ctx.userId,
      })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "cooling.start",
      entityType: "product_temperature",
      entityId: row!.id,
      after: row,
    });
    const warn =
      m?.maxQuantityKg && qty && toDecimal(qty).gt(toDecimal(m.maxQuantityKg))
        ? `Quantité au-dessus du conseillé pour ${m.name} (${m.maxQuantityKg.replace(".", ",")} kg) : répartissez si possible.`
        : null;
    return { ...row!, warning: warn };
  });
}

/**
 * C01-375 : contrôle fini ou annulé par un collègue pendant la saisie. Le refus dit sa mesure et son heure, et que la sienne
 * n'est pas gardée : « déjà terminé » laissait croire qu'elle était au registre.
 */
export function refusSuiviClos(r: Pick<typeof P.$inferSelect, "productLabel" | "cancelledAt" | "endAt" | "endTemp">) {
  const fin = r.endAt && r.endTemp ? ` à ${r.endTemp.replace(".", ",")} °C (${aMoment(r.endAt)})` : "";
  return new HaccpError(
    `« ${r.productLabel} » est ${r.cancelledAt ? "annulé" : `déjà terminé${fin}`} : votre mesure n'est pas enregistrée.`,
  );
}

/**
 * Appli HACCP, tour 15 : deux tablettes sur le même refroidissement. Dans la transaction, la ligne est verrouillée : une mesure
 * ne s'ajoute plus après la fin, et la fin est jugée avec toutes les mesures, même celle qu'un collègue prend au même moment.
 */
async function lockRunning(tx: Pick<DB, "select">, id: string) {
  const [cur] = await tx.select().from(P).where(eq(P.id, id)).for("update");
  if (!cur) throw new HaccpError("Refroidissement introuvable.", { code: "introuvable" });
  if (cur.status !== "en_cours" || cur.cancelledAt) throw refusSuiviClos(cur);
}

async function loadRunning(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new HaccpError("Refroidissement introuvable.", { code: "introuvable" });
  const [r] = await dbx
    .select()
    .from(P)
    .where(and(eq(P.id, id), eq(P.organizationId, ctx.organizationId), eq(P.kind, "refroidissement")));
  if (!r) throw new HaccpError("Refroidissement introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, r.establishmentId, dbx);
  if (r.status !== "en_cours" || r.cancelledAt) throw refusSuiviClos(r);
  return r;
}

/** Mention ajoutée à une mesure faite sans réseau (visible dans le dossier et l'historique). */
export const OFFLINE_NOTE = "saisi hors ligne";

/**
 * HACCP-09 : heure d'une mesure faite sans réseau (heure de l'appareil, 12 h au plus, 72 h pour un responsable, pas dans le futur), jamais avant
 * le début du refroidissement.
 */
function offlineCoolingTime(r: { startAt: Date }, o: OfflineMark, now: Date, canManage = false): Date {
  const at = offlineTime(o, now, canManage);
  if (at.getTime() < new Date(r.startAt).getTime())
    throw new HaccpError("Heure de mesure avant le début du refroidissement : vérifiez l'heure de l'appareil.");
  return at;
}

/** Ajoute un point intermédiaire (heure serveur, ou heure de l'appareil si la mesure a été faite sans réseau). */
export async function addCoolingPoint(
  ctx: AccessContext,
  input: {
    id: string;
    temperature: string;
    note?: string | null;
    offline?: OfflineMark | null;
    clientRef?: string | null;
  },
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.record");
  // Renvoi d'une mesure déjà reçue : rien de plus (jamais deux fois). Tour 12 HACCP (v0.880) : aussi pour l'envoi en
  // ligne, qui porte l'identifiant d'appareil de la copie gardée si le délai est dépassé.
  const ref = input.offline?.clientRef ?? input.clientRef ?? "";
  if (isUuid(ref)) {
    const [done] = await dbx
      .select()
      .from(PT)
      .where(and(eq(PT.organizationId, ctx.organizationId), eq(PT.clientRef, ref)));
    if (done) return done;
  }
  const r = await loadRunning(ctx, input.id, dbx);
  const t = temp(input.temperature);
  const at = input.offline ? offlineCoolingTime(r, input.offline, now, hasPermission(ctx, "haccp.manage")) : now;
  const typed = input.note?.trim().slice(0, 160) || null;
  const note = input.offline ? [typed, OFFLINE_NOTE].filter(Boolean).join(" · ") : typed;
  return dbx.transaction(async (tx) => {
    await lockRunning(tx, r.id);
    const [row] = await tx
      .insert(PT)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: r.establishmentId,
        productTemperatureId: r.id,
        measuredAt: at,
        temperature: t,
        note,
        recordedBy: ctx.userId,
        clientRef: isUuid(ref) ? ref : null,
      })
      .onConflictDoNothing()
      .returning();
    if (!row) {
      // Appli HACCP, tour 37 : réseau lent, la même mesure repartie avant la fin du premier envoi. La mesure déjà enregistrée
      // est rendue, au lieu d'une erreur disant à tort que rien n'a été enregistré.
      const [kept] = await tx
        .select()
        .from(PT)
        .where(and(eq(PT.organizationId, ctx.organizationId), eq(PT.clientRef, ref)));
      return kept!;
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "cooling.point",
      entityType: "product_temperature",
      entityId: r.id,
      after: row,
    });
    return row!;
  });
}

async function pointsOf(organizationId: string, ids: string[], dbx: Pick<DB, "select">) {
  if (!ids.length) return new Map<string, { point: typeof PT.$inferSelect; by: string }[]>();
  const rows = await dbx
    .select({ point: PT, by: schema.users.displayName })
    .from(PT)
    .innerJoin(schema.users, eq(schema.users.id, PT.recordedBy))
    .where(and(eq(PT.organizationId, organizationId), inArray(PT.productTemperatureId, ids)))
    .orderBy(asc(PT.measuredAt));
  const out = new Map<string, typeof rows>();
  for (const r of rows) out.set(r.point.productTemperatureId, [...(out.get(r.point.productTemperatureId) ?? []), r]);
  return out;
}

/** Courbe mesurée (points annulés exclus). */
export function curveOf(
  r: typeof P.$inferSelect,
  points: { point: typeof PT.$inferSelect; by?: string }[],
  startBy?: string | null,
  endBy?: string | null,
): CurvePoint[] {
  return [
    { at: new Date(r.startAt), temp: r.startTemp, kind: "debut" as const, by: startBy ?? null },
    ...points
      .filter((p) => !p.point.cancelledAt)
      .map((p) => ({
        at: new Date(p.point.measuredAt),
        temp: p.point.temperature,
        kind: "point" as const,
        note: p.point.note,
        by: p.by ?? null,
      })),
    ...(r.endAt && r.endTemp
      ? [{ at: new Date(r.endAt), temp: r.endTemp, kind: "fin" as const, by: endBy ?? null }]
      : []),
  ];
}

/** Écart toléré entre la fin déjà reçue et son renvoi (heure du serveur d'un côté, de l'appareil de l'autre). */
const SAME_END_MS = 10 * 60_000;

async function finishedCooling(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) return null;
  const [r] = await dbx
    .select()
    .from(P)
    .where(
      and(
        eq(P.id, id),
        eq(P.organizationId, ctx.organizationId),
        eq(P.kind, "refroidissement"),
        eq(P.status, "termine"),
        isNull(P.cancelledAt),
      ),
    );
  if (!r) return null;
  await requireEstablishment(ctx, r.establishmentId, dbx);
  return r;
}

/** Renvoi de la même fin après une coupure : la fin déjà reçue, sinon rien. Une autre mesure de fin est refusée avec la raison. */
async function replayedEnd(
  ctx: AccessContext,
  input: { id: string; offline?: OfflineMark | null },
  t: string,
  dbx: DB,
) {
  if (!input.offline) return null;
  const done = await finishedCooling(ctx, input.id, dbx);
  if (!done?.endAt || !done.endTemp) return null;
  const gap = Math.abs(new Date(done.endAt).getTime() - Date.parse(input.offline.at));
  if (done.completedBy === ctx.userId && toDecimal(done.endTemp).eq(toDecimal(t)) && gap <= SAME_END_MS)
    return { ...done, minutes: null, problems: [] as string[], remarks: [] as string[] };
  throw new HaccpError(
    `« ${done.productLabel} » a été terminé entre-temps avec une autre mesure (${done.endTemp.replace(".", ",")} °C) : la vôtre n'est pas enregistrée.`,
  );
}

/** Termine : mesure de fin, sortie de zone de danger et conformité calculées par le serveur ; action corrective si écart. */
export async function finishCooling(
  ctx: AccessContext,
  input: {
    id: string;
    temperature: string;
    correctiveAction?: string | null;
    comment?: string | null;
    offline?: OfflineMark | null;
  },
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.record");
  const t = temp(input.temperature);
  const replayed = await replayedEnd(ctx, input, t, dbx);
  if (replayed) return replayed;
  let r: Awaited<ReturnType<typeof loadRunning>>;
  try {
    r = await loadRunning(ctx, input.id, dbx);
  } catch (e) {
    // Le premier envoi de cette même fin vient de passer entre les deux lectures.
    const twin = await replayedEnd(ctx, input, t, dbx);
    if (twin) return twin;
    throw e;
  }
  return dbx.transaction(async (tx) => {
    try {
      await lockRunning(tx, r.id);
    } catch (e) {
      // Tour 37 : le premier envoi de cette même fin vient de passer pendant l'attente du verrou.
      const twin = await replayedEnd(ctx, input, t, tx as unknown as DB);
      if (twin) return twin;
      throw e;
    }
    const pts = (await pointsOf(ctx.organizationId, [r.id], tx)).get(r.id) ?? [];
    const endAt = input.offline ? offlineCoolingTime(r, input.offline, now, hasPermission(ctx, "haccp.manage")) : now;
    const lastPoint = pts.filter((p) => !p.point.cancelledAt).at(-1);
    if (lastPoint && endAt.getTime() < new Date(lastPoint.point.measuredAt).getTime())
      throw new HaccpError("Heure de fin avant la dernière mesure : vérifiez l'heure de l'appareil.");
    const curve = [...curveOf(r, pts), { at: endAt, temp: t, kind: "fin" as const }];
    const a = analyseCooling(curve, { targetTemp: r.targetTemp, maxMinutes: r.maxMinutes, finished: true });
    const typed = input.correctiveAction?.trim() || null;
    // C01-088 : fin mesurée sans réseau, jamais refusée une fois l'équipe partie.
    const action = input.offline && !a.conform ? offlineCorrectiveText(typed) : typed;
    if (!a.conform && !action)
      throw new HaccpError(
        `Non conforme (${a.problems.join(", ")}) : indiquez l'action corrective (produit jeté, consommé immédiatement…).`,
      );
    if (!a.conform && !input.offline && correctiveTextProblem(action))
      throw new HaccpError(`Action corrective : ${correctiveTextProblem(action)}`);
    const comment =
      [r.comment, input.comment?.trim(), input.offline ? `fin ${OFFLINE_NOTE}` : null].filter(Boolean).join(" · ") ||
      null;
    const [row] = await tx
      .update(P)
      .set({
        endAt,
        endTemp: t,
        status: "termine",
        conform: a.conform,
        correctiveAction: a.conform ? null : action,
        completedBy: ctx.userId,
        comment,
        dangerExitAt: a.dangerExitAt,
        dangerMinutes: a.dangerMinutes,
      })
      .where(and(eq(P.id, r.id), eq(P.status, "en_cours"), isNull(P.cancelledAt)))
      .returning();
    if (!row) throw new HaccpError("Ce contrôle est déjà terminé.");
    await settleRunningLate(tx, r);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "cooling.finish",
      entityType: "product_temperature",
      entityId: r.id,
      before: r,
      after: row,
    });
    if (!a.conform)
      await openRecordedNcTx(tx, ctx, {
        establishmentId: r.establishmentId,
        source: "refroidissement",
        sourceId: r.id,
        title: `Refroidissement « ${r.productLabel} » : ${a.problems.join(", ")}`,
        action,
        href: `/haccp/refroidissement?e=${r.establishmentId}`,
        detectedAt: endAt,
      });
    return { ...row!, minutes: a.elapsedMinutes, problems: a.problems, remarks: a.remarks };
  });
}

/** Annule un point mal saisi (motif obligatoire, il reste visible barré). */
export async function cancelCoolingPoint(ctx: AccessContext, pointId: string, reason: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.manage");
  const why = motifSaisi(reason);
  if (why.length < 3) throw new HaccpError("Indiquez le motif de l'annulation.");
  if (!isUuid(pointId)) throw new HaccpError("Mesure introuvable.", { code: "introuvable" });
  const [p] = await dbx
    .select()
    .from(PT)
    .where(and(eq(PT.id, pointId), eq(PT.organizationId, ctx.organizationId)));
  if (!p) throw new HaccpError("Mesure introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, p.establishmentId, dbx);
  if (p.cancelledAt) throw new HaccpError("Cette mesure est déjà annulée.");
  const [parent] = await dbx.select({ status: P.status }).from(P).where(eq(P.id, p.productTemperatureId));
  if (parent?.status !== "en_cours")
    throw new HaccpError("Refroidissement terminé : annulez le refroidissement entier avec un motif.");
  await dbx.transaction(async (tx) => {
    await lockRunning(tx, p.productTemperatureId);
    const proved = await underTargetInTime(tx, p.productTemperatureId);
    const [row] = await tx
      .update(PT)
      .set({ cancelledAt: new Date(), cancelledBy: ctx.userId, cancelReason: why.slice(0, 300) })
      .where(and(eq(PT.id, pointId), isNull(PT.cancelledAt)))
      .returning();
    if (!row) throw new HaccpError("Cette mesure est déjà annulée.");
    if (proved && !(await underTargetInTime(tx, p.productTemperatureId)))
      await reopenRunningLate(tx, { ...p, id: p.productTemperatureId, kind: "refroidissement" });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "cooling.point_cancel",
      entityType: "product_temperature",
      entityId: p.productTemperatureId,
      before: p,
      after: row,
    });
  });
}

/** Refroidissements d'une période (ou en cours), avec leurs points et l'auteur de chaque mesure. */
export async function listCoolings(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  opts: { inProgressOnly?: boolean; id?: string; limit?: number } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.view");
  if (!establishmentIds.length) return [];
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const ender = sql<string | null>`(SELECT display_name FROM users WHERE users.id = ${P.completedBy})`;
  const rows = await dbx
    .select({ row: P, establishmentName: schema.establishments.name, by: schema.users.displayName, endBy: ender })
    .from(P)
    .innerJoin(schema.establishments, eq(schema.establishments.id, P.establishmentId))
    .innerJoin(schema.users, eq(schema.users.id, P.recordedBy))
    .where(
      and(
        eq(P.organizationId, ctx.organizationId),
        inArray(P.establishmentId, establishmentIds),
        eq(P.kind, "refroidissement"),
        opts.id
          ? isUuid(opts.id)
            ? eq(P.id, opts.id)
            : sql`false`
          : opts.inProgressOnly
            ? and(eq(P.status, "en_cours"), isNull(P.cancelledAt))
            : serviceDayBetween(P.startAt, period.from, period.to),
      ),
    )
    .orderBy(desc(P.startAt), desc(P.id))
    .limit(opts.limit ?? 2000);
  const pts = await pointsOf(
    ctx.organizationId,
    rows.map((r) => r.row.id),
    dbx,
  );
  return rows.map((r) => {
    const points = pts.get(r.row.id) ?? [];
    const curve = curveOf(r.row, points, r.by, r.endBy);
    return { ...r, points, curve };
  });
}
