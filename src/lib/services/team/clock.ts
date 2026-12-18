/**
 * Pointeuse (module « Pointeuse », phase 4) : borne partagée où chaque salarié pointe avec son code PIN,
 * présences du jour, écarts avec le planning, corrections tracées et report des heures dans le planning.
 * L'heure d'un pointage en ligne est celle du serveur ; hors ligne, celle de l'appareil, marquée « à valider ».
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { and, asc, desc, eq, gte, inArray, isNull, lte, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import {
  CLOCK_KINDS,
  OFFLINE_MAX_AGE_HOURS,
  PIN_LOCK_MINUTES,
  PIN_MAX_FAILURES,
  allowedNext,
  buildSessions,
  compareWithPlan,
  parisHHMM,
  planGaps,
  pinProblem,
  plannedMinutes,
  serviceDay,
  punchDayCandidates,
  resolvePunchDay,
  stateAfter,
  workedMinutes,
  type ClockKind,
} from "@/lib/team/clock";
import { hashPassword, verifyPassword } from "@/lib/services/core/auth";
import { writeAudit } from "@/lib/services/core/audit";
import { validateShift } from "@/lib/services/team/planning";
import { requireEstablishment } from "@/lib/services/core/scope";
import { loadAccessContext } from "@/lib/services/core/access";
import { sniffMime } from "@/lib/services/team/employee-space";
import {
  GEOFENCE_DEFAULT_RADIUS_M,
  GEOFENCE_MAX_RADIUS_M,
  GEOFENCE_MIN_RADIUS_M,
  checkGeofence,
  validLatLng,
  type GeoZone,
} from "@/lib/team/geofence";
import { assertPeriodOpen } from "@/lib/services/finance/period-guard";

export class ClockError extends Error {}

const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date invalide");
const kindSchema = z.enum(CLOCK_KINDS, { message: "Type de pointage invalide" });
const fullName = (e: { firstName: string; lastName: string; birthName: string }) =>
  `${e.firstName} ${e.lastName || e.birthName}`.trim();

async function loadEmployee(ctx: AccessContext, employeeId: string, dbx: DB) {
  if (!isUuid(employeeId)) throw new ClockError("Salarié introuvable.");
  const [e] = await dbx
    .select()
    .from(schema.employees)
    .where(and(eq(schema.employees.id, employeeId), eq(schema.employees.organizationId, ctx.organizationId)));
  if (!e) throw new ClockError("Salarié introuvable.");
  await requireEstablishment(ctx, e.establishmentId, dbx);
  return e;
}

/* ───────────── Codes PIN ───────────── */

export async function setPin(ctx: AccessContext, employeeId: string, pin: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "clock.manage");
  const e = await loadEmployee(ctx, employeeId, dbx);
  if (e.archivedAt) throw new ClockError("Ce salarié est sorti des effectifs.");
  const p = pin.trim();
  const problem = pinProblem(p);
  if (problem) throw new ClockError(problem);
  const pinHash = await hashPassword(p);
  await dbx.transaction(async (tx) => {
    await tx
      .insert(schema.clockPins)
      .values({ employeeId, organizationId: ctx.organizationId, pinHash, updatedBy: ctx.userId })
      .onConflictDoUpdate({
        target: schema.clockPins.employeeId,
        set: { pinHash, failedAttempts: 0, lockedUntil: null, updatedBy: ctx.userId, updatedAt: new Date() },
      });
    // Le code lui-même n'est jamais journalisé.
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "clock.pin_set",
      entityType: "employee",
      entityId: employeeId,
    });
  });
}

/* Qui choisit le code (v0.160) : le responsable seul, ou aussi le salarié depuis son profil. */

export async function getPinPolicy(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "clock.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  return { byEmployee: (await qrSettings(ctx.organizationId, establishmentId, dbx))?.pinByEmployee ?? false };
}

export async function setPinPolicy(
  ctx: AccessContext,
  establishmentId: string,
  byEmployee: boolean,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "clock.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const t = schema.clockQrSettings;
  await dbx.transaction(async (tx) => {
    await tx
      .insert(t)
      .values({
        establishmentId,
        organizationId: ctx.organizationId,
        secret: randomBytes(32).toString("base64url"),
        pinByEmployee: byEmployee,
        updatedBy: ctx.userId,
      })
      .onConflictDoUpdate({
        target: t.establishmentId,
        set: { pinByEmployee: byEmployee, updatedBy: ctx.userId, updatedAt: new Date() },
        where: eq(t.organizationId, ctx.organizationId),
      });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "clock.pin_policy",
      entityType: "establishment",
      entityId: establishmentId,
      after: { byEmployee },
    });
  });
}

/** Un salarié connecté (espace salarié ou accès HACCP) voit l'état de son propre code. */
function assertSelfPin(ctx: AccessContext) {
  if (!hasPermission(ctx, "self.view") && !hasPermission(ctx, "haccp.record")) assertPermission(ctx, "self.view");
}

/** Fiches salarié du compte connecté : a-t-il un code, peut-il le choisir lui-même. */
export async function myPinStatus(ctx: AccessContext, dbx: DB = defaultDb) {
  assertSelfPin(ctx);
  const rows = await dbx
    .select({
      id: schema.employees.id,
      est: schema.establishments.name,
      estId: schema.employees.establishmentId,
      pin: schema.clockPins.employeeId,
      byEmployee: schema.clockQrSettings.pinByEmployee,
    })
    .from(schema.employees)
    .innerJoin(schema.establishments, eq(schema.establishments.id, schema.employees.establishmentId))
    .leftJoin(schema.clockPins, eq(schema.clockPins.employeeId, schema.employees.id))
    .leftJoin(schema.clockQrSettings, eq(schema.clockQrSettings.establishmentId, schema.employees.establishmentId))
    .where(
      and(
        eq(schema.employees.organizationId, ctx.organizationId),
        eq(schema.employees.userId, ctx.userId),
        isNull(schema.employees.archivedAt),
      ),
    )
    .orderBy(asc(schema.establishments.name));
  return rows.map((r) => ({ employeeId: r.id, establishment: r.est, hasPin: !!r.pin, canChoose: !!r.byEmployee }));
}

/** Le salarié choisit son propre code, si le responsable l'a permis pour son établissement. Le code n'est jamais journalisé. */
export async function setOwnPin(ctx: AccessContext, employeeId: string, pin: string, dbx: DB = defaultDb) {
  assertSelfPin(ctx);
  if (!isUuid(employeeId)) throw new ClockError("Salarié introuvable.");
  const [e] = await dbx
    .select()
    .from(schema.employees)
    .where(
      and(
        eq(schema.employees.id, employeeId),
        eq(schema.employees.organizationId, ctx.organizationId),
        eq(schema.employees.userId, ctx.userId),
      ),
    );
  if (!e || e.archivedAt) throw new ClockError("Salarié introuvable.");
  if (!(await qrSettings(ctx.organizationId, e.establishmentId, dbx))?.pinByEmployee)
    throw new ClockError("Votre responsable fixe lui-même les codes : demandez-lui de changer le vôtre.");
  const p = pin.trim();
  const problem = pinProblem(p);
  if (problem) throw new ClockError(problem);
  const pinHash = await hashPassword(p);
  await dbx.transaction(async (tx) => {
    await tx
      .insert(schema.clockPins)
      .values({ employeeId, organizationId: ctx.organizationId, pinHash, updatedBy: ctx.userId })
      .onConflictDoUpdate({
        target: schema.clockPins.employeeId,
        set: { pinHash, failedAttempts: 0, lockedUntil: null, updatedBy: ctx.userId, updatedAt: new Date() },
      });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "clock.pin_self_set",
      entityType: "employee",
      entityId: employeeId,
    });
  });
}

/** Salariés actifs d'un établissement et état de leur code (jamais le code). */
export async function pinList(
  ctx: AccessContext,
  establishmentId: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "clock.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const rows = await dbx
    .select({ e: schema.employees, p: schema.clockPins })
    .from(schema.employees)
    .leftJoin(schema.clockPins, eq(schema.clockPins.employeeId, schema.employees.id))
    .where(
      and(
        eq(schema.employees.organizationId, ctx.organizationId),
        eq(schema.employees.establishmentId, establishmentId),
        isNull(schema.employees.archivedAt),
      ),
    )
    .orderBy(asc(schema.employees.team), asc(schema.employees.firstName));
  return rows.map(({ e, p }) => ({
    id: e.id,
    name: fullName(e),
    team: e.team,
    hasPin: !!p,
    locked: !!p?.lockedUntil && p.lockedUntil > now,
    updatedAt: p?.updatedAt ?? null,
  }));
}

/* ───────────── Borne ───────────── */

async function dayEvents(ctx: AccessContext, establishmentId: string, days: string[], dbx: DB, employeeId?: string) {
  return dbx
    .select()
    .from(schema.clockEvents)
    .where(
      and(
        eq(schema.clockEvents.organizationId, ctx.organizationId),
        eq(schema.clockEvents.establishmentId, establishmentId),
        inArray(schema.clockEvents.day, days),
        ne(schema.clockEvents.status, "annule"),
        ...(employeeId ? [eq(schema.clockEvents.employeeId, employeeId)] : []),
      ),
    )
    .orderBy(asc(schema.clockEvents.at));
}

/** Journée de service d'un pointage de ce salarié (RH-05) : services de nuit et ouvertures avant 5 h. */
async function punchDay(
  ctx: AccessContext,
  establishmentId: string,
  employeeId: string,
  at: Date,
  kind: ClockKind | null,
  dbx: DB,
): Promise<string> {
  const ev = await dayEvents(ctx, establishmentId, punchDayCandidates(at), dbx, employeeId);
  return resolvePunchDay(at, kind, (d) => {
    const mine = ev.filter((x) => x.day === d && x.at.getTime() <= at.getTime());
    const l = mine[mine.length - 1];
    return l ? { kind: l.kind as ClockKind, at: l.at } : null;
  });
}

/** Liste de la borne : prénom et état de chacun (aucune donnée personnelle). */
export async function kioskRoster(
  ctx: AccessContext,
  establishmentId: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "clock.kiosk");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const day = serviceDay(now);
  const people = await dbx
    .select({
      id: schema.employees.id,
      firstName: schema.employees.firstName,
      lastName: schema.employees.lastName,
      birthName: schema.employees.birthName,
      team: schema.employees.team,
    })
    .from(schema.employees)
    .innerJoin(schema.clockPins, eq(schema.clockPins.employeeId, schema.employees.id))
    .where(
      and(
        eq(schema.employees.organizationId, ctx.organizationId),
        eq(schema.employees.establishmentId, establishmentId),
        isNull(schema.employees.archivedAt),
      ),
    )
    .orderBy(asc(schema.employees.team), asc(schema.employees.firstName));
  const ev = await dayEvents(ctx, establishmentId, [day], dbx);
  const shifts = await dbx
    .select({ employeeId: schema.shifts.employeeId, startTime: schema.shifts.startTime })
    .from(schema.shifts)
    .where(
      and(
        eq(schema.shifts.organizationId, ctx.organizationId),
        eq(schema.shifts.establishmentId, establishmentId),
        eq(schema.shifts.date, day),
      ),
    );
  return {
    establishment: { id: est.id, name: est.name },
    day,
    people: people.map((p) => {
      const mine = ev.filter((e) => e.employeeId === p.id);
      const last = (mine[mine.length - 1]?.kind ?? null) as ClockKind | null;
      const planned = shifts
        .filter((s) => s.employeeId === p.id)
        .map((s) => s.startTime)
        .sort();
      return {
        id: p.id,
        label: `${p.firstName} ${(p.lastName || p.birthName).charAt(0)}.`,
        team: p.team,
        state: stateAfter(last),
        next: allowedNext(last),
        since: mine.length ? parisHHMM(mine[mine.length - 1]!.at) : null,
        plannedAt: planned[0] ?? null,
      };
    }),
  };
}

const punchSchema = z.object({
  establishmentId: z.string().uuid("Établissement invalide"),
  employeeId: z.string().uuid("Salarié invalide"),
  kind: kindSchema,
  pin: z.string().optional(),
});
type PunchSource = "borne" | "qr" | "telephone";
const PUNCH_AUDIT: Record<PunchSource, string> = {
  borne: "clock.punch",
  qr: "clock.punch_qr",
  telephone: "clock.punch_phone",
};
async function record(
  ctx: AccessContext,
  e: typeof schema.employees.$inferSelect,
  establishmentId: string,
  kind: ClockKind,
  now: Date,
  dbx: DB,
  resetPin = false,
  source: PunchSource = "borne",
  geo: { distanceM: number; accuracyM: number } | null = null,
  mealTaken: boolean | null = null,
) {
  const day = await punchDay(ctx, establishmentId, e.id, now, kind, dbx);
  // Mois clos (FIN-004) : la nuit du 1er, la journée de service peut encore appartenir au mois clôturé.
  await assertPeriodOpen(dbx, ctx.organizationId, establishmentId, day, (m) => new ClockError(m));
  return dbx.transaction(async (tx) => {
    // Course au pointage (TEC-006) : verrou par salarié, puis relecture du dernier pointage DANS la transaction.
    // Deux appuis simultanés (borne + téléphone, réseau lent) passent l'un après l'autre : le second voit le premier.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`clock:${e.id}`}))`);
    const mine = await dayEvents(ctx, establishmentId, [day], tx as unknown as DB, e.id);
    const last = (mine[mine.length - 1]?.kind ?? null) as ClockKind | null;
    if (!allowedNext(last).includes(kind))
      throw new ClockError("Ce pointage ne suit pas le précédent : actualisez la borne.");
    if (last && now.getTime() - mine[mine.length - 1]!.at.getTime() < 60_000)
      throw new ClockError("Pointage déjà enregistré il y a moins d'une minute.");
    if (resetPin)
      await tx.update(schema.clockPins).set({ failedAttempts: 0 }).where(eq(schema.clockPins.employeeId, e.id));
    const [row] = await tx
      .insert(schema.clockEvents)
      .values({
        organizationId: ctx.organizationId,
        establishmentId,
        employeeId: e.id,
        kind,
        at: now,
        day,
        source,
        status: "ok",
        createdBy: ctx.userId,
        geoDistanceM: geo?.distanceM ?? null,
        geoAccuracyM: geo?.accuracyM ?? null,
        mealTaken,
      })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: PUNCH_AUDIT[source],
      entityType: "clock_event",
      entityId: row!.id,
      after: {
        employeeId: e.id,
        kind,
        at: now.toISOString(),
        ...(geo ? { distanceM: geo.distanceM } : {}),
        ...(mealTaken !== null ? { mealTaken } : {}),
      },
    });
    return { id: row!.id, firstName: e.firstName, kind, time: parisHHMM(now) };
  });
}

/**
 * Vérifie le code PIN d'un salarié (borne, tablette HACCP) : l'essai est compté de façon atomique avant la vérification,
 * 5 erreurs bloquent 5 minutes. Pas de contrôle de droit ici : l'appelant l'a fait.
 */
export async function verifyEmployeePin(
  ctx: AccessContext,
  employeeId: string,
  code: string,
  now: Date,
  dbx: DB = defaultDb,
) {
  const t = schema.clockPins;
  const lockedMessage = (until: Date) =>
    `Trop d'erreurs : réessayez dans ${Math.max(1, Math.ceil((until.getTime() - now.getTime()) / 60000))} min ou voyez votre responsable.`;
  // L'essai est réservé (compté) de façon atomique AVANT la vérification du code : des appuis simultanés
  // ne peuvent pas tous lire le même compteur, et le 5e essai pose le blocage avant même la vérification.
  const lockUntil = new Date(now.getTime() + PIN_LOCK_MINUTES * 60000);
  const reachesLimit = sql`${t.failedAttempts} + 1 >= ${PIN_MAX_FAILURES}`;
  const [row] = await dbx
    .update(t)
    .set({
      failedAttempts: sql`CASE WHEN ${reachesLimit} THEN 0 ELSE ${t.failedAttempts} + 1 END`,
      lockedUntil: sql`CASE WHEN ${reachesLimit} THEN ${lockUntil.toISOString()}::timestamptz ELSE ${t.lockedUntil} END`,
    })
    .where(
      and(
        eq(t.employeeId, employeeId),
        eq(t.organizationId, ctx.organizationId),
        or(isNull(t.lockedUntil), lte(t.lockedUntil, now)),
      ),
    )
    .returning({ pinHash: t.pinHash, lockedUntil: t.lockedUntil });
  if (!row) {
    const [cur] = await dbx
      .select({ lockedUntil: t.lockedUntil })
      .from(t)
      .where(and(eq(t.employeeId, employeeId), eq(t.organizationId, ctx.organizationId)));
    if (!cur) throw new ClockError("Pas de code PIN : demandez-le à votre responsable.");
    throw new ClockError(lockedMessage(cur.lockedUntil && cur.lockedUntil > now ? cur.lockedUntil : lockUntil));
  }
  const lockedNow = !!row.lockedUntil && row.lockedUntil > now;
  if (!(await verifyPassword(row.pinHash, code.trim()))) {
    if (lockedNow)
      await writeAudit(dbx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "clock.pin_locked",
        entityType: "employee",
        entityId: employeeId,
      });
    throw new ClockError(
      lockedNow ? `Code incorrect. Pointage bloqué ${PIN_LOCK_MINUTES} minutes.` : "Code incorrect.",
    );
  }
  // Bon code : le compteur repart de zéro (et un blocage posé par cet essai même est levé).
  await dbx
    .update(t)
    .set({ failedAttempts: 0, lockedUntil: null })
    .where(and(eq(t.employeeId, employeeId), eq(t.organizationId, ctx.organizationId)));
}

/** Pointage à la borne : code PIN vérifié, heure du serveur. */
export async function punch(
  ctx: AccessContext,
  input: z.input<typeof punchSchema>,
  now: Date = new Date(),
  dbx: DB = defaultDb,
  photo: Uint8Array | null = null,
  extra: { signature?: Uint8Array | null; mealTaken?: boolean | null } = {},
) {
  assertPermission(ctx, "clock.kiosk");
  const v = punchSchema.parse(input);
  const shot = punchPhoto(photo);
  const sign = punchSignature(extra.signature);
  await requireEstablishment(ctx, v.establishmentId, dbx);
  const e = await loadEmployee(ctx, v.employeeId, dbx);
  if (e.establishmentId !== v.establishmentId || e.archivedAt)
    throw new ClockError("Ce salarié ne pointe pas dans cet établissement.");
  // Sans code (borne « shifts du jour », v0.176) : la signature fait preuve. La photo dépend du réglage de l'établissement
  // (v0.412, audit RH-002) : la CNIL juge excessive une photo systématique, elle n'est exigée qu'en mode « toujours ».
  // A-28 (v0.560) : en mode « hasard », le serveur refait le tirage ; une photo tirée mais absente (caméra en panne,
  // tablette modifiée) n'empêche pas de pointer mais reste écrite dans le journal du pointage.
  let photoMissing = false;
  if (v.pin === undefined) {
    if (!sign) throw new ClockError("Signature obligatoire pour pointer.");
    const mode = await readPhotoMode(ctx.organizationId, v.establishmentId, dbx);
    if (!shot && mode === "toujours") throw new ClockError("Photo obligatoire pour pointer dans cet établissement.");
    if (!shot && mode === "hasard")
      photoMissing = await photoDrawn(ctx.organizationId, v.establishmentId, e.id, v.kind, dbx);
  } else await verifyEmployeePin(ctx, e.id, v.pin, now, dbx);
  const r = await record(
    ctx,
    e,
    v.establishmentId,
    v.kind,
    now,
    dbx,
    false,
    "borne",
    null,
    v.kind === "out" && typeof extra.mealTaken === "boolean" ? extra.mealTaken : null,
  );
  if (photoMissing)
    await writeAudit(dbx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "clock.photo_missing",
      entityType: "clock_event",
      entityId: r.id,
      after: { employeeId: e.id, kind: v.kind, reason: "photo tirée au sort mais absente" },
    });
  const cutoff = new Date(now.getTime() - PHOTO_KEEP_DAYS * 86_400_000);
  if (shot) {
    await dbx
      .insert(schema.clockEventPhotos)
      .values({ eventId: r.id, organizationId: ctx.organizationId, mime: shot.mime, data: shot.data });
    // Les photos ne servent qu'à lever un doute sur le moment : effacées après 31 jours.
    await dbx
      .delete(schema.clockEventPhotos)
      .where(
        and(
          eq(schema.clockEventPhotos.organizationId, ctx.organizationId),
          lte(schema.clockEventPhotos.createdAt, cutoff),
        ),
      );
  }
  if (sign) {
    await dbx
      .insert(schema.clockEventSignatures)
      .values({ eventId: r.id, organizationId: ctx.organizationId, mime: sign.mime, data: sign.data });
    // Même durée que les photos : la signature n'a d'utilité que le temps de valider l'émargement.
    await dbx
      .delete(schema.clockEventSignatures)
      .where(
        and(
          eq(schema.clockEventSignatures.organizationId, ctx.organizationId),
          lte(schema.clockEventSignatures.createdAt, cutoff),
        ),
      );
  }
  return { ...r, photo: !!shot, signature: !!sign };
}

export const MAX_PUNCH_SIGNATURE = 60 * 1024;
/** Signature au doigt de la borne : image PNG reconnue par sa signature, 60 Ko au plus. null si absente. */
export function punchSignature(bytes: Uint8Array | null | undefined): { data: Buffer; mime: string } | null {
  if (!bytes || !bytes.length) return null;
  if (bytes.length > MAX_PUNCH_SIGNATURE) throw new ClockError("Signature trop lourde : 60 Ko au maximum.");
  if (sniffMime(bytes) !== "image/png") throw new ClockError("La signature doit être une image PNG.");
  return { data: Buffer.from(bytes), mime: "image/png" };
}

/** Signature d'un pointage, pour le responsable (31 jours au plus). */
export async function clockEventSignature(ctx: AccessContext, eventId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "clock.manage");
  if (!isUuid(eventId)) return null;
  const [r] = await dbx
    .select({ p: schema.clockEventSignatures, est: schema.clockEvents.establishmentId })
    .from(schema.clockEventSignatures)
    .innerJoin(schema.clockEvents, eq(schema.clockEvents.id, schema.clockEventSignatures.eventId))
    .where(
      and(
        eq(schema.clockEventSignatures.eventId, eventId),
        eq(schema.clockEventSignatures.organizationId, ctx.organizationId),
      ),
    );
  if (!r) return null;
  await requireEstablishment(ctx, r.est, dbx);
  return { mime: r.p.mime, data: r.p.data };
}

/* ───────────── Photo au pointage (facultative, borne appairée) ───────────── */

export const PHOTO_KEEP_DAYS = 31;

/**
 * Audit ChatGPT PEO-04 (v0.563) : photos et signatures de pointage effacées après 31 jours par le planificateur, quelle que
 * soit la voie du pointage (borne, QR, téléphone, hors ligne). Avant, la purge n'avait lieu qu'au pointage suivant à la borne.
 * Toutes organisations : traitement technique, sans session.
 */
export async function purgeExpiredPunchProofs(now: Date = new Date(), dbx: DB = defaultDb): Promise<number> {
  const cutoff = new Date(now.getTime() - PHOTO_KEEP_DAYS * 86_400_000);
  return withoutTenant(async () => {
    const p = await dbx
      .delete(schema.clockEventPhotos)
      .where(lte(schema.clockEventPhotos.createdAt, cutoff))
      .returning({ id: schema.clockEventPhotos.eventId });
    const g = await dbx
      .delete(schema.clockEventSignatures)
      .where(lte(schema.clockEventSignatures.createdAt, cutoff))
      .returning({ id: schema.clockEventSignatures.eventId });
    return p.length + g.length;
  });
}
export const MAX_PUNCH_PHOTO = 300 * 1024;

/** Photo prise par la borne : JPEG ou WebP reconnu par sa signature, 300 Ko au plus. null si absente. */
export function punchPhoto(bytes: Uint8Array | null | undefined): { data: Buffer; mime: string } | null {
  if (!bytes || !bytes.length) return null;
  if (bytes.length > MAX_PUNCH_PHOTO) throw new ClockError("Photo trop lourde : 300 Ko au maximum.");
  const mime = sniffMime(bytes);
  if (mime !== "image/jpeg" && mime !== "image/webp")
    throw new ClockError("La photo doit être une image JPEG ou WebP.");
  return { data: Buffer.from(bytes), mime };
}

/** Photo d'un pointage, pour le responsable (31 jours au plus). */
export async function clockEventPhoto(ctx: AccessContext, eventId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "clock.manage");
  if (!isUuid(eventId)) return null;
  const [r] = await dbx
    .select({ p: schema.clockEventPhotos, est: schema.clockEvents.establishmentId })
    .from(schema.clockEventPhotos)
    .innerJoin(schema.clockEvents, eq(schema.clockEvents.id, schema.clockEventPhotos.eventId))
    .where(
      and(eq(schema.clockEventPhotos.eventId, eventId), eq(schema.clockEventPhotos.organizationId, ctx.organizationId)),
    );
  if (!r) return null;
  await requireEstablishment(ctx, r.est, dbx);
  return { mime: r.p.mime, data: r.p.data };
}

/* ───────────── Pointage par QR code (téléphone du salarié) ───────────── */

/** Le code affiché change toutes les 30 s et reste accepté 2 minutes : une photo du code ne sert pas plus tard. */
export const QR_WINDOW_SECONDS = 30;
const QR_VALID_WINDOWS = 4;
const qrWindow = (now: Date) => Math.floor(now.getTime() / (QR_WINDOW_SECONDS * 1000));
const qrSign = (secret: string, establishmentId: string, w: number) =>
  createHmac("sha256", secret).update(`altair-clock:${establishmentId}:${w}`).digest("base64url").slice(0, 22);

async function qrSettings(organizationId: string, establishmentId: string, dbx: DB) {
  const [r] = await dbx
    .select()
    .from(schema.clockQrSettings)
    .where(
      and(
        eq(schema.clockQrSettings.establishmentId, establishmentId),
        eq(schema.clockQrSettings.organizationId, organizationId),
      ),
    );
  return r ?? null;
}

export async function getQrEnabled(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "clock.kiosk");
  await requireEstablishment(ctx, establishmentId, dbx);
  return (await qrSettings(ctx.organizationId, establishmentId, dbx))?.enabled ?? false;
}

/* ───────────── Photo à la borne (v0.412, audit RH-002) ───────────── */

/** « jamais », « hasard » (environ 1 pointage sur 5) ou « toujours ». Par défaut « hasard » (recommandation CNIL : pas de photo systématique). */
export const PHOTO_MODES = ["jamais", "hasard", "toujours"] as const;
export type PhotoMode = (typeof PHOTO_MODES)[number];
export const PHOTO_MODE_LABEL: Record<PhotoMode, string> = {
  jamais: "Jamais",
  hasard: "Au hasard",
  toujours: "À chaque pointage",
};
const asPhotoMode = (v: string | null | undefined): PhotoMode =>
  (PHOTO_MODES as readonly string[]).includes(v ?? "") ? (v as PhotoMode) : "hasard";

/** Part des pointages photographiés en mode « hasard » (environ 1 sur 5). */
export const PHOTO_RANDOM_SHARE = 0.2;

/**
 * Audit 60 métiers A-28 (v0.560) : tirage au sort de la photo fait par le SERVEUR, pas par la tablette. Le tirage est
 * figé jusqu'au prochain pointage du salarié (clé : salarié, type de pointage, dernier pointage) : redemander ne change
 * pas le résultat, et une tablette modifiée ne peut pas l'éviter sans que cela se voie dans le journal.
 */
async function photoDrawn(
  organizationId: string,
  establishmentId: string,
  employeeId: string,
  kind: ClockKind,
  dbx: DB,
): Promise<boolean> {
  const settings = await qrSettings(organizationId, establishmentId, dbx);
  const mode = asPhotoMode(settings?.photoMode);
  if (mode !== "hasard") return mode === "toujours";
  const [last] = await dbx
    .select({ id: schema.clockEvents.id })
    .from(schema.clockEvents)
    .where(and(eq(schema.clockEvents.organizationId, organizationId), eq(schema.clockEvents.employeeId, employeeId)))
    .orderBy(desc(schema.clockEvents.at))
    .limit(1);
  const key = settings?.secret ?? process.env.ALTAIR_ENCRYPTION_KEY ?? "altair-photo";
  const h = createHmac("sha256", key)
    .update(`altair-photo:${employeeId}:${kind}:${last?.id ?? "-"}`)
    .digest();
  return h.readUInt32BE(0) / 2 ** 32 < PHOTO_RANDOM_SHARE;
}

/** La borne demande au serveur si ce pointage doit être photographié (A-28). */
export async function kioskPhotoNeeded(
  ctx: AccessContext,
  input: { establishmentId: string; employeeId: string; kind: ClockKind },
  dbx: DB = defaultDb,
): Promise<boolean> {
  assertPermission(ctx, "clock.kiosk");
  const v = punchSchema.omit({ pin: true }).parse(input);
  await requireEstablishment(ctx, v.establishmentId, dbx);
  const e = await loadEmployee(ctx, v.employeeId, dbx);
  if (e.establishmentId !== v.establishmentId) throw new ClockError("Ce salarié ne pointe pas dans cet établissement.");
  return photoDrawn(ctx.organizationId, v.establishmentId, e.id, v.kind, dbx);
}

export async function readPhotoMode(
  organizationId: string,
  establishmentId: string,
  dbx: DB = defaultDb,
): Promise<PhotoMode> {
  return asPhotoMode((await qrSettings(organizationId, establishmentId, dbx))?.photoMode);
}

export async function getPhotoMode(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
): Promise<PhotoMode> {
  assertPermission(ctx, "clock.kiosk");
  await requireEstablishment(ctx, establishmentId, dbx);
  return readPhotoMode(ctx.organizationId, establishmentId, dbx);
}

/** Change le réglage de photo de la borne d'un établissement (responsable). */
export async function setPhotoMode(
  ctx: AccessContext,
  establishmentId: string,
  mode: string,
  dbx: DB = defaultDb,
  reason: string | null = null,
) {
  assertPermission(ctx, "clock.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  if (!(PHOTO_MODES as readonly string[]).includes(mode)) throw new ClockError("Réglage de photo inconnu.");
  // Audit 60 métiers A-14 (v0.554) : photo systématique jugée excessive par la CNIL sauf motif (fraude constatée) : motif écrit, gardé au journal.
  const why = reason?.trim().slice(0, 300) ?? "";
  if (mode === "toujours" && why.length < 10)
    throw new ClockError(
      "« À chaque pointage » : écrivez le motif (par exemple une fraude constatée), 10 caractères au moins.",
    );
  const t = schema.clockQrSettings;
  await dbx.transaction(async (tx) => {
    const before = await readPhotoMode(ctx.organizationId, establishmentId, tx as unknown as DB);
    await tx
      .insert(t)
      .values({
        establishmentId,
        organizationId: ctx.organizationId,
        secret: randomBytes(32).toString("base64url"),
        photoMode: mode as PhotoMode,
        updatedBy: ctx.userId,
      })
      .onConflictDoUpdate({
        target: t.establishmentId,
        set: { photoMode: mode as PhotoMode, updatedBy: ctx.userId, updatedAt: new Date() },
        where: eq(t.organizationId, ctx.organizationId),
      });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "clock.photo_mode",
      entityType: "establishment",
      entityId: establishmentId,
      before: { photoMode: before },
      after: { photoMode: mode, ...(mode === "toujours" ? { reason: why } : {}) },
    });
  });
}

/** Active ou coupe le pointage par QR code pour un établissement (clé de signature créée à la première activation). */
export async function setQrEnabled(ctx: AccessContext, establishmentId: string, enabled: boolean, dbx: DB = defaultDb) {
  assertPermission(ctx, "clock.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const t = schema.clockQrSettings;
  await dbx.transaction(async (tx) => {
    await tx
      .insert(t)
      .values({
        establishmentId,
        organizationId: ctx.organizationId,
        enabled,
        secret: randomBytes(32).toString("base64url"),
        updatedBy: ctx.userId,
      })
      .onConflictDoUpdate({
        target: t.establishmentId,
        set: { enabled, updatedBy: ctx.userId, updatedAt: new Date() },
        where: eq(t.organizationId, ctx.organizationId),
      });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "clock.qr_settings",
      entityType: "establishment",
      entityId: establishmentId,
      after: { enabled },
    });
  });
}

/** Code à afficher sur la borne ; null si le pointage par QR code est coupé. */
export async function kioskQrToken(
  ctx: AccessContext,
  establishmentId: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "clock.kiosk");
  await requireEstablishment(ctx, establishmentId, dbx);
  const s = await qrSettings(ctx.organizationId, establishmentId, dbx);
  if (!s?.enabled) return null;
  const w = qrWindow(now);
  return {
    token: qrSign(s.secret, establishmentId, w),
    refreshInMs: (w + 1) * QR_WINDOW_SECONDS * 1000 - now.getTime(),
  };
}

/** Vérifie le code scanné et retrouve la fiche salarié du compte connecté dans cet établissement. */
async function qrContext(ctx: AccessContext, establishmentId: string, token: string, now: Date, dbx: DB) {
  assertPermission(ctx, "self.view");
  if (!isUuid(establishmentId)) throw new ClockError("QR code inconnu : scannez celui de la borne.");
  const s = await qrSettings(ctx.organizationId, establishmentId, dbx);
  if (!s?.enabled) throw new ClockError("Le pointage par QR code n'est pas activé dans cet établissement.");
  const w = qrWindow(now);
  const given = Buffer.from(String(token).slice(0, 64));
  const ok = Array.from({ length: QR_VALID_WINDOWS }, (_, i) =>
    Buffer.from(qrSign(s.secret, establishmentId, w - i)),
  ).some((b) => b.length === given.length && timingSafeEqual(b, given));
  if (!ok) throw new ClockError("Ce QR code a expiré : scannez à nouveau celui de la borne.");
  const [e] = await dbx
    .select()
    .from(schema.employees)
    .where(
      and(
        eq(schema.employees.organizationId, ctx.organizationId),
        eq(schema.employees.userId, ctx.userId),
        eq(schema.employees.establishmentId, establishmentId),
        isNull(schema.employees.archivedAt),
      ),
    );
  if (!e)
    throw new ClockError(
      "Votre compte n'est relié à aucune fiche salarié de cet établissement : voyez votre responsable.",
    );
  const [est] = await dbx
    .select({ name: schema.establishments.name })
    .from(schema.establishments)
    .where(eq(schema.establishments.id, establishmentId));
  return { e, establishmentName: est?.name ?? "" };
}

/** Ce que voit le salarié après avoir scanné : son état et les pointages possibles. */
export async function qrPunchInfo(
  ctx: AccessContext,
  establishmentId: string,
  token: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  const { e, establishmentName } = await qrContext(ctx, establishmentId, token, now, dbx);
  const mine = await dayEvents(
    ctx,
    establishmentId,
    [await punchDay(ctx, establishmentId, e.id, now, null, dbx)],
    dbx,
    e.id,
  );
  const last = (mine[mine.length - 1]?.kind ?? null) as ClockKind | null;
  return {
    establishmentName,
    firstName: e.firstName,
    state: stateAfter(last),
    next: allowedNext(last),
    since: mine.length ? parisHHMM(mine[mine.length - 1]!.at) : null,
  };
}

const qrPunchSchema = z.object({
  establishmentId: z.string().uuid("QR code inconnu"),
  token: z.string().min(1).max(64),
  kind: kindSchema,
});

/** Pointage depuis le téléphone du salarié, après scan du QR code de la borne (heure du serveur). */
export async function punchQr(
  ctx: AccessContext,
  input: z.input<typeof qrPunchSchema>,
  now: Date = new Date(),
  dbx: DB = defaultDb,
  signature: Uint8Array | null = null,
) {
  const v = qrPunchSchema.parse(input);
  // RH-08 (v0.542) : comme à la borne, la signature au doigt fait preuve du pointage.
  const sign = punchSignature(signature);
  if (!sign) throw new ClockError("Signature obligatoire pour pointer.");
  const { e } = await qrContext(ctx, v.establishmentId, v.token, now, dbx);
  // Le compte du salarié n'a pas forcément accès à l'établissement en gestion : la vérification porte sur sa fiche.
  const r = await record(
    { ...ctx, establishmentIds: [v.establishmentId] },
    e,
    v.establishmentId,
    v.kind,
    now,
    dbx,
    false,
    "qr",
  );
  await keepSignature(dbx, ctx.organizationId, r.id, sign);
  return r;
}

/** Signature d'un pointage par QR code ou téléphone (RH-08) : même durée de conservation que celles de la borne. */
async function keepSignature(dbx: DB, organizationId: string, eventId: string, sign: { data: Buffer; mime: string }) {
  await dbx.insert(schema.clockEventSignatures).values({ eventId, organizationId, mime: sign.mime, data: sign.data });
}

const offlineSchema = z.object({
  establishmentId: z.string().uuid(),
  employeeId: z.string().uuid(),
  kind: kindSchema,
  at: z.string().datetime({ offset: true, message: "Heure invalide" }),
});

/**
 * Pointage fait pendant une coupure réseau : sans code PIN (rien n'est gardé sur l'appareil),
 * heure de l'appareil, enregistré « à valider » par un responsable.
 */
export async function punchOffline(
  ctx: AccessContext,
  input: z.input<typeof offlineSchema>,
  now: Date = new Date(),
  dbx: DB = defaultDb,
  signature: Uint8Array | null = null,
) {
  assertPermission(ctx, "clock.kiosk");
  const v = offlineSchema.parse(input);
  const sign = punchSignature(signature);
  await requireEstablishment(ctx, v.establishmentId, dbx);
  const e = await loadEmployee(ctx, v.employeeId, dbx);
  if (e.establishmentId !== v.establishmentId || e.archivedAt)
    throw new ClockError("Ce salarié ne pointe pas dans cet établissement.");
  const at = new Date(v.at);
  if (at.getTime() > now.getTime() + 2 * 60_000)
    throw new ClockError("Heure du pointage dans le futur : vérifiez l'heure de la tablette.");
  if (now.getTime() - at.getTime() > OFFLINE_MAX_AGE_HOURS * 3600_000)
    throw new ClockError("Pointage hors ligne trop ancien : à saisir par le responsable.");
  const day = await punchDay(ctx, v.establishmentId, e.id, at, v.kind as ClockKind, dbx);
  await assertPeriodOpen(dbx, ctx.organizationId, v.establishmentId, day, (m) => new ClockError(m));
  const kind = v.kind;
  const [dup] = await dbx
    .select({ id: schema.clockEvents.id })
    .from(schema.clockEvents)
    .where(
      and(
        eq(schema.clockEvents.employeeId, e.id),
        eq(schema.clockEvents.kind, kind),
        // RH-06 : le serveur a pu enregistrer sans répondre ; la tablette renvoie alors le même pointage, à quelques
        // secondes près. Même salarié, même type, à 2 minutes près = doublon.
        gte(schema.clockEvents.at, new Date(at.getTime() - 2 * 60_000)),
        lte(schema.clockEvents.at, new Date(at.getTime() + 2 * 60_000)),
        ne(schema.clockEvents.status, "annule"),
      ),
    );
  if (dup) return { id: dup.id, duplicate: true };
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .insert(schema.clockEvents)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: v.establishmentId,
        employeeId: e.id,
        kind,
        at,
        day,
        source: "hors_ligne",
        status: "a_valider",
        createdBy: ctx.userId,
      })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "clock.punch_offline",
      entityType: "clock_event",
      entityId: row!.id,
      after: { employeeId: e.id, kind, at: at.toISOString(), signature: !!sign },
    });
    if (sign)
      await tx
        .insert(schema.clockEventSignatures)
        .values({ eventId: row!.id, organizationId: ctx.organizationId, mime: sign.mime, data: sign.data });
    return { id: row!.id, duplicate: false };
  });
}

/* ───────────── Responsable : présences, corrections ───────────── */

/** Journée de pointage : chaque salarié prévu ou pointé, ses périodes, ses heures et les écarts. */
/**
 * Lignes du jour (pointages, shifts prévus, écarts) d'un établissement. Ne vérifie aucun droit : l'appelant a vérifié
 * clock.view et l'établissement (dayBoard, déclencheurs « pointage » des automatisations).
 */
export async function clockDayRowsUnchecked(
  ctx: AccessContext,
  establishmentId: string,
  d: string,
  now: Date,
  dbx: DB = defaultDb,
) {
  const all = await dbx
    .select()
    .from(schema.clockEvents)
    .where(
      and(
        eq(schema.clockEvents.organizationId, ctx.organizationId),
        eq(schema.clockEvents.establishmentId, establishmentId),
        eq(schema.clockEvents.day, d),
      ),
    )
    .orderBy(asc(schema.clockEvents.at));
  const shifts = await dbx
    .select()
    .from(schema.shifts)
    .where(
      and(
        eq(schema.shifts.organizationId, ctx.organizationId),
        eq(schema.shifts.establishmentId, establishmentId),
        eq(schema.shifts.date, d),
      ),
    );
  const ids = [
    ...new Set([...all.map((e) => e.employeeId), ...shifts.flatMap((s) => (s.employeeId ? [s.employeeId] : []))]),
  ];
  const people = ids.length
    ? await dbx
        .select()
        .from(schema.employees)
        .where(and(eq(schema.employees.organizationId, ctx.organizationId), inArray(schema.employees.id, ids)))
    : [];
  return people
    .map((p) => {
      const events = all.filter((e) => e.employeeId === p.id);
      const valid = events.filter((e) => e.status !== "annule");
      const counted = valid.filter((e) => e.status === "ok");
      const { sessions, issues } = buildSessions(counted.map((e) => ({ kind: e.kind as ClockKind, at: e.at })));
      const mineShifts = shifts.filter((s) => s.employeeId === p.id);
      const gaps = compareWithPlan(mineShifts, sessions, now, d);
      const pending = valid.filter((e) => e.status === "a_valider").length;
      return {
        employee: { id: p.id, name: fullName(p), team: p.team },
        shifts: mineShifts.map((s) => ({
          id: s.id,
          startTime: s.startTime,
          endTime: s.endTime,
          breakMinutes: s.breakMinutes,
          validated: !!s.validatedAt,
          minutes: plannedMinutes(s),
        })),
        events,
        sessions,
        worked: workedMinutes(sessions),
        planned: mineShifts.reduce((t, s) => t + plannedMinutes(s), 0),
        state: stateAfter((counted[counted.length - 1]?.kind ?? null) as ClockKind | null),
        issues: [...issues, ...gaps, ...(pending ? [`${pending} pointage(s) hors ligne à valider`] : [])],
        pending,
        planGaps: planGaps(mineShifts, sessions, now, d),
      };
    })
    .sort((a, b) => a.employee.team.localeCompare(b.employee.team) || a.employee.name.localeCompare(b.employee.name));
}

export async function dayBoard(
  ctx: AccessContext,
  establishmentId: string,
  day: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "clock.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const d = isoDate.parse(day);
  const rows = await clockDayRowsUnchecked(ctx, establishmentId, d, now, dbx);
  const staff = await dbx
    .select({
      id: schema.employees.id,
      firstName: schema.employees.firstName,
      lastName: schema.employees.lastName,
      birthName: schema.employees.birthName,
    })
    .from(schema.employees)
    .where(
      and(
        eq(schema.employees.organizationId, ctx.organizationId),
        eq(schema.employees.establishmentId, establishmentId),
        isNull(schema.employees.archivedAt),
      ),
    )
    .orderBy(asc(schema.employees.firstName));
  const eventIds = rows.flatMap((r) => r.events.map((e) => e.id));
  const photos =
    eventIds.length && hasPermission(ctx, "clock.manage")
      ? (
          await dbx
            .select({ id: schema.clockEventPhotos.eventId })
            .from(schema.clockEventPhotos)
            .where(
              and(
                eq(schema.clockEventPhotos.organizationId, ctx.organizationId),
                inArray(schema.clockEventPhotos.eventId, eventIds),
              ),
            )
        ).map((x) => x.id)
      : [];
  return {
    day: d,
    rows,
    photos,
    present: rows.filter((r) => r.state === "present").length,
    onBreak: rows.filter((r) => r.state === "pause").length,
    withIssues: rows.filter((r) => r.issues.length).length,
    employees: staff.map((s) => ({ id: s.id, name: fullName(s) })),
  };
}

/** Semaine : minutes pointées et prévues par salarié et par jour (journées de service). */
export async function weekBoard(ctx: AccessContext, establishmentId: string, monday: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "clock.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const start = isoDate.parse(monday);
  const days = Array.from({ length: 7 }, (_, i) => {
    const t = new Date(`${start}T12:00:00Z`);
    t.setUTCDate(t.getUTCDate() + i);
    return t.toISOString().slice(0, 10);
  });
  const ev = await dbx
    .select()
    .from(schema.clockEvents)
    .where(
      and(
        eq(schema.clockEvents.organizationId, ctx.organizationId),
        eq(schema.clockEvents.establishmentId, establishmentId),
        gte(schema.clockEvents.day, days[0]!),
        lte(schema.clockEvents.day, days[6]!),
        eq(schema.clockEvents.status, "ok"),
      ),
    )
    .orderBy(asc(schema.clockEvents.at));
  const shifts = await dbx
    .select()
    .from(schema.shifts)
    .where(
      and(
        eq(schema.shifts.organizationId, ctx.organizationId),
        eq(schema.shifts.establishmentId, establishmentId),
        gte(schema.shifts.date, days[0]!),
        lte(schema.shifts.date, days[6]!),
      ),
    );
  const ids = [
    ...new Set([...ev.map((e) => e.employeeId), ...shifts.flatMap((s) => (s.employeeId ? [s.employeeId] : []))]),
  ];
  const people = ids.length
    ? await dbx
        .select()
        .from(schema.employees)
        .where(and(eq(schema.employees.organizationId, ctx.organizationId), inArray(schema.employees.id, ids)))
    : [];
  const rows = people
    .map((p) => {
      const cells = days.map((day) => {
        const { sessions } = buildSessions(
          ev
            .filter((e) => e.employeeId === p.id && e.day === day)
            .map((e) => ({ kind: e.kind as ClockKind, at: e.at })),
        );
        const planned = shifts
          .filter((s) => s.employeeId === p.id && s.date === day)
          .reduce((t, s) => t + plannedMinutes(s), 0);
        return { day, worked: workedMinutes(sessions), planned };
      });
      const worked = cells.some((c) => c.worked === null) ? null : cells.reduce((t, c) => t + (c.worked ?? 0), 0);
      return {
        employee: { id: p.id, name: fullName(p), team: p.team },
        cells,
        worked,
        planned: cells.reduce((t, c) => t + c.planned, 0),
      };
    })
    .sort((a, b) => a.employee.team.localeCompare(b.employee.team) || a.employee.name.localeCompare(b.employee.name));
  return { days, rows };
}

async function loadEvent(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new ClockError("Pointage introuvable.");
  const [e] = await dbx
    .select()
    .from(schema.clockEvents)
    .where(and(eq(schema.clockEvents.id, id), eq(schema.clockEvents.organizationId, ctx.organizationId)));
  if (!e) throw new ClockError("Pointage introuvable.");
  await requireEstablishment(ctx, e.establishmentId, dbx);
  return e;
}

const manualSchema = z.object({
  employeeId: z.string().uuid("Salarié obligatoire"),
  kind: kindSchema,
  day: isoDate,
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Heure au format HH:MM"),
  reason: z.string().trim().min(3, "Motif obligatoire (3 caractères au moins)").max(300),
});

/** Heure de Paris d'une journée de service : avant 5 h, c'est le lendemain calendaire. */
function parisInstant(day: string, hhmm: string): Date {
  const [h] = hhmm.split(":").map(Number) as [number];
  const base = new Date(`${day}T12:00:00Z`);
  if (h < 5) base.setUTCDate(base.getUTCDate() + 1);
  const date = base.toISOString().slice(0, 10);
  // Décalage de Paris pour cette date (heure d'hiver +1, d'été +2).
  for (const off of [1, 2]) {
    const guess = new Date(`${date}T${hhmm}:00${off === 1 ? "+01:00" : "+02:00"}`);
    if (parisHHMM(guess) === hhmm) return guess;
  }
  return new Date(`${date}T${hhmm}:00+01:00`);
}

/** Pointage oublié, saisi par un responsable avec un motif. */
export async function addManualEvent(
  ctx: AccessContext,
  input: z.input<typeof manualSchema>,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "clock.manage");
  const v = manualSchema.parse(input);
  const e = await loadEmployee(ctx, v.employeeId, dbx);
  const at = parisInstant(v.day, v.time);
  if (at > now) throw new ClockError("Un pointage ne se saisit pas à l'avance.");
  // Mois clos (FIN-004) : les pointages d'un mois clôturé ne bougent plus (ils comptent dans sa masse salariale).
  await assertPeriodOpen(dbx, ctx.organizationId, e.establishmentId, v.day, (m) => new ClockError(m));
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .insert(schema.clockEvents)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: e.establishmentId,
        employeeId: e.id,
        kind: v.kind,
        at,
        day: v.day,
        source: "manuel",
        status: "ok",
        reason: v.reason,
        createdBy: ctx.userId,
        reviewedBy: ctx.userId,
        reviewedAt: now,
      })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "clock.manual",
      entityType: "clock_event",
      entityId: row!.id,
      after: row,
    });
    return row!;
  });
}

export async function cancelEvent(
  ctx: AccessContext,
  id: string,
  reason: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "clock.manage");
  const before = await loadEvent(ctx, id, dbx);
  if (before.status === "annule") throw new ClockError("Pointage déjà annulé.");
  await assertPeriodOpen(dbx, ctx.organizationId, before.establishmentId, before.day, (m) => new ClockError(m));
  const r = reason.trim();
  if (r.length < 3) throw new ClockError("Motif obligatoire (3 caractères au moins).");
  await dbx.transaction(async (tx) => {
    const [row] = await tx
      .update(schema.clockEvents)
      .set({ status: "annule", cancelReason: r.slice(0, 300), reviewedBy: ctx.userId, reviewedAt: now })
      .where(eq(schema.clockEvents.id, id))
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "clock.cancel",
      entityType: "clock_event",
      entityId: id,
      before,
      after: row,
    });
  });
}

/** Valide un pointage fait hors ligne : il compte alors dans les heures. */
export async function approveEvent(ctx: AccessContext, id: string, now: Date = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "clock.manage");
  const before = await loadEvent(ctx, id, dbx);
  if (before.status !== "a_valider") throw new ClockError("Ce pointage n'attend pas de validation.");
  await assertPeriodOpen(dbx, ctx.organizationId, before.establishmentId, before.day, (m) => new ClockError(m));
  await dbx.transaction(async (tx) => {
    const [row] = await tx
      .update(schema.clockEvents)
      .set({ status: "ok", reviewedBy: ctx.userId, reviewedAt: now })
      .where(eq(schema.clockEvents.id, id))
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "clock.approve",
      entityType: "clock_event",
      entityId: id,
      before,
      after: row,
    });
  });
}

/**
 * Reporte les heures pointées dans le planning (heures réelles) pour les shifts non validés de la journée.
 * Un salarié n'est reporté que si sa journée est complète : un seul shift prévu, toutes les périodes terminées,
 * aucun pointage à valider ni incohérence. Les autres restent à valider à la main.
 */
export async function applyToPlanning(
  ctx: AccessContext,
  establishmentId: string,
  day: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "clock.manage");
  if (!hasPermission(ctx, "team.manage"))
    throw new ClockError("Le report dans le planning demande le droit de gérer le planning.");
  const board = await dayBoard(ctx, establishmentId, day, now, dbx);
  let applied = 0;
  const skipped: string[] = [];
  for (const r of board.rows) {
    const open = r.shifts.filter((s) => !s.validated);
    if (!open.length) continue;
    const blocking = r.issues.filter((i) => !i.startsWith("Retard") && !i.startsWith("Départ "));
    if (open.length > 1 || r.shifts.length > 1) {
      skipped.push(`${r.employee.name} : plusieurs shifts`);
      continue;
    }
    if (!r.sessions.length) {
      skipped.push(`${r.employee.name} : aucun pointage`);
      continue;
    }
    if (blocking.length || r.worked === null) {
      skipped.push(`${r.employee.name} : ${blocking[0] ?? "journée incomplète"}`);
      continue;
    }
    const first = r.sessions[0]!,
      last = r.sessions[r.sessions.length - 1]!;
    const span = Math.round((last.end!.getTime() - first.start.getTime()) / 60000);
    const breakMinutes = Math.min(240, Math.max(0, span - (r.worked ?? 0)));
    await validateShift(
      ctx,
      open[0]!.id,
      { actualStart: parisHHMM(first.start), actualEnd: parisHHMM(last.end!), actualBreakMinutes: breakMinutes },
      dbx,
    );
    applied++;
  }
  await writeAudit(dbx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "clock.apply_planning",
    entityType: "establishment",
    entityId: establishmentId,
    after: { day, applied, skipped },
  });
  return { applied, skipped };
}

/* ───────────── Pointage depuis le téléphone (v0.101) ───────────── */

const PHONE_SETTINGS_DEFAULT = {
  phoneEnabled: false,
  zone: null as GeoZone | null,
  autoApply: false,
  autoApplyBy: null as string | null,
  autoAppliedDay: null as string | null,
};

function phoneSettingsOf(r: typeof schema.clockQrSettings.$inferSelect | null) {
  if (!r) return { ...PHONE_SETTINGS_DEFAULT };
  const zone =
    r.geoLat !== null && r.geoLng !== null && r.geoRadiusM !== null
      ? { lat: Number(r.geoLat), lng: Number(r.geoLng), radiusM: r.geoRadiusM }
      : null;
  return {
    phoneEnabled: r.phoneEnabled,
    zone,
    autoApply: r.autoApply,
    autoApplyBy: r.autoApplyBy,
    autoAppliedDay: r.autoAppliedDay,
  };
}

/** Réglages du pointage par téléphone et du report automatique d'un établissement. */
export async function getPhoneSettings(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "clock.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const r = await qrSettings(ctx.organizationId, establishmentId, dbx);
  const out = phoneSettingsOf(r);
  let autoApplyByName: string | null = null;
  if (out.autoApplyBy) {
    const [u] = await dbx
      .select({ name: schema.users.displayName })
      .from(schema.users)
      .where(eq(schema.users.id, out.autoApplyBy));
    autoApplyByName = u?.name ?? null;
  }
  return { ...out, autoApplyByName };
}

export const phoneSettingsSchema = z
  .object({
    phoneEnabled: z.boolean(),
    /** Zone facultative : les trois valeurs ensemble, ou aucune. */
    lat: z.number().nullable(),
    lng: z.number().nullable(),
    radiusM: z
      .number()
      .int(`Rayon en mètres entiers`)
      .min(GEOFENCE_MIN_RADIUS_M, `Rayon de ${GEOFENCE_MIN_RADIUS_M} m au moins`)
      .max(GEOFENCE_MAX_RADIUS_M, `Rayon de ${GEOFENCE_MAX_RADIUS_M} m au plus`)
      .nullable(),
    autoApply: z.boolean(),
  })
  .superRefine((v, c) => {
    const set = [v.lat, v.lng].filter((x) => x !== null).length;
    if (set === 1)
      c.addIssue({
        code: "custom",
        path: ["lat"],
        message: "Indiquez la latitude et la longitude, ou aucune des deux.",
      });
    if (set === 2 && !validLatLng({ lat: v.lat!, lng: v.lng! }))
      c.addIssue({ code: "custom", path: ["lat"], message: "Coordonnées invalides." });
  });

/**
 * Active ou coupe le pointage par téléphone, pose ou retire la zone, et le report automatique des heures.
 * Le report automatique agit ensuite avec les droits de la personne qui l'active (elle doit pouvoir gérer le planning).
 */
export async function setPhoneSettings(
  ctx: AccessContext,
  establishmentId: string,
  input: z.input<typeof phoneSettingsSchema>,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "clock.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const v = phoneSettingsSchema.parse(input);
  if (v.autoApply && !hasPermission(ctx, "team.manage"))
    throw new ClockError("Le report automatique demande le droit de gérer le planning.");
  const hasZone = v.lat !== null && v.lng !== null;
  const before = await qrSettings(ctx.organizationId, establishmentId, dbx);
  const t = schema.clockQrSettings;
  const values = {
    phoneEnabled: v.phoneEnabled,
    geoLat: hasZone ? v.lat!.toFixed(6) : null,
    geoLng: hasZone ? v.lng!.toFixed(6) : null,
    geoRadiusM: hasZone ? (v.radiusM ?? GEOFENCE_DEFAULT_RADIUS_M) : null,
    autoApply: v.autoApply,
    // La personne qui (ré)active le report en devient le garant ; le couper efface ce lien.
    autoApplyBy: v.autoApply ? (before?.autoApply && before.autoApplyBy ? before.autoApplyBy : ctx.userId) : null,
    updatedBy: ctx.userId,
    updatedAt: new Date(),
  };
  await dbx.transaction(async (tx) => {
    await tx
      .insert(t)
      .values({
        establishmentId,
        organizationId: ctx.organizationId,
        enabled: before?.enabled ?? false,
        secret: randomBytes(32).toString("base64url"),
        ...values,
      })
      .onConflictDoUpdate({ target: t.establishmentId, set: values, where: eq(t.organizationId, ctx.organizationId) });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "clock.phone_settings",
      entityType: "establishment",
      entityId: establishmentId,
      before: before ? phoneSettingsOf(before) : null,
      after: {
        phoneEnabled: values.phoneEnabled,
        zone: hasZone ? { radiusM: values.geoRadiusM } : null,
        autoApply: values.autoApply,
      },
    });
  });
}

/** Fiches salarié du compte connecté et ce qu'il peut pointer depuis son téléphone, établissement par établissement. */
export async function myPhoneClock(ctx: AccessContext, now: Date = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "self.view");
  const mine = await dbx
    .select({ e: schema.employees, est: schema.establishments.name, st: schema.clockQrSettings })
    .from(schema.employees)
    .innerJoin(schema.establishments, eq(schema.establishments.id, schema.employees.establishmentId))
    .leftJoin(schema.clockQrSettings, eq(schema.clockQrSettings.establishmentId, schema.employees.establishmentId))
    .where(
      and(
        eq(schema.employees.organizationId, ctx.organizationId),
        eq(schema.employees.userId, ctx.userId),
        isNull(schema.employees.archivedAt),
      ),
    )
    .orderBy(asc(schema.establishments.name));
  const day = serviceDay(now);
  const out = [];
  for (const { e, est, st } of mine) {
    const settings = phoneSettingsOf(st);
    const ev = await dayEvents({ ...ctx, establishmentIds: [e.establishmentId] }, e.establishmentId, [day], dbx, e.id);
    const counted = ev.filter((x) => x.status === "ok");
    const last = (counted[counted.length - 1]?.kind ?? null) as ClockKind | null;
    out.push({
      employeeId: e.id,
      firstName: e.firstName,
      establishmentId: e.establishmentId,
      establishmentName: est,
      phoneEnabled: settings.phoneEnabled,
      zone: settings.zone ? { radiusM: settings.zone.radiusM } : null,
      qrEnabled: st?.enabled ?? false,
      state: stateAfter(last),
      next: allowedNext(last),
      since: counted.length ? parisHHMM(counted[counted.length - 1]!.at) : null,
      today: counted.map((x) => ({ kind: x.kind as ClockKind, time: parisHHMM(x.at), source: x.source })),
    });
  }
  return out;
}

const phonePunchSchema = z.object({
  establishmentId: z.string().uuid("Établissement invalide"),
  kind: kindSchema,
  position: z.object({ lat: z.number(), lng: z.number(), accuracy: z.number() }).nullable(),
});

/**
 * Pointage depuis le téléphone du salarié, connecté à son espace : heure du serveur. Si l'établissement a posé une zone,
 * la position du téléphone doit s'y trouver (seules la distance et la précision sont gardées).
 */
export async function punchPhone(
  ctx: AccessContext,
  input: z.input<typeof phonePunchSchema>,
  now: Date = new Date(),
  dbx: DB = defaultDb,
  signature: Uint8Array | null = null,
) {
  assertPermission(ctx, "self.view");
  const v = phonePunchSchema.parse(input);
  const sign = punchSignature(signature);
  if (!sign) throw new ClockError("Signature obligatoire pour pointer.");
  const [e] = await dbx
    .select()
    .from(schema.employees)
    .where(
      and(
        eq(schema.employees.organizationId, ctx.organizationId),
        eq(schema.employees.userId, ctx.userId),
        eq(schema.employees.establishmentId, v.establishmentId),
        isNull(schema.employees.archivedAt),
      ),
    );
  if (!e)
    throw new ClockError(
      "Votre compte n'est relié à aucune fiche salarié de cet établissement : voyez votre responsable.",
    );
  const settings = phoneSettingsOf(await qrSettings(ctx.organizationId, v.establishmentId, dbx));
  if (!settings.phoneEnabled)
    throw new ClockError("Le pointage par téléphone n'est pas activé dans cet établissement : pointez sur la borne.");
  let geo: { distanceM: number; accuracyM: number } | null = null;
  if (settings.zone) {
    const verdict = checkGeofence(settings.zone, v.position);
    if (!verdict.ok) {
      // Le refus est tracé (sans la position) : le responsable voit les tentatives hors zone.
      await writeAudit(dbx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "clock.phone_refused",
        entityType: "employee",
        entityId: e.id,
        after: { kind: v.kind, reason: verdict.reason, distanceM: verdict.distanceM, accuracyM: verdict.accuracyM },
      });
      throw new ClockError(verdict.message);
    }
    geo = { distanceM: verdict.distanceM, accuracyM: verdict.accuracyM };
  }
  // Le compte du salarié n'a pas forcément accès à l'établissement en gestion : la vérification porte sur sa fiche.
  const r = await record(
    { ...ctx, establishmentIds: [v.establishmentId] },
    e,
    v.establishmentId,
    v.kind,
    now,
    dbx,
    false,
    "telephone",
    geo,
  );
  await keepSignature(dbx, ctx.organizationId, r.id, sign);
  return r;
}

/* ───────────── Report automatique des heures pointées dans le planning ───────────── */

/** Heure de Paris à partir de laquelle la journée de service de la veille est reportée (fermetures tardives terminées). */
export const AUTO_APPLY_HOUR = 6;

/**
 * Chaque matin, reporte dans le planning les heures pointées de la veille (journées complètes seulement, mêmes règles
 * que le bouton « Reporter »), pour les établissements qui l'ont activé. Agit avec les droits de la personne qui a activé
 * le report ; si elle ne les a plus, rien n'est reporté et l'audit le dit. Une seule passe par jour et par établissement.
 */
export async function runClockAutoApply(now: Date = new Date(), dbx: DB = defaultDb) {
  if (Number(parisHHMM(now).slice(0, 2)) < AUTO_APPLY_HOUR) return { establishments: 0, applied: 0 };
  const today = serviceDay(now);
  const t = new Date(`${today}T12:00:00Z`);
  t.setUTCDate(t.getUTCDate() - 1);
  const day = t.toISOString().slice(0, 10);
  const rows = await dbx
    .select()
    .from(schema.clockQrSettings)
    .where(
      and(
        eq(schema.clockQrSettings.autoApply, true),
        or(isNull(schema.clockQrSettings.autoAppliedDay), sql`${schema.clockQrSettings.autoAppliedDay} < ${day}`),
      ),
    );
  let establishments = 0,
    applied = 0;
  for (const r of rows) {
    // La journée est marquée faite d'abord : une erreur ne relance pas le report toutes les 15 minutes.
    const [claimed] = await dbx
      .update(schema.clockQrSettings)
      .set({ autoAppliedDay: day })
      .where(
        and(
          eq(schema.clockQrSettings.establishmentId, r.establishmentId),
          or(isNull(schema.clockQrSettings.autoAppliedDay), sql`${schema.clockQrSettings.autoAppliedDay} < ${day}`),
        ),
      )
      .returning({ id: schema.clockQrSettings.establishmentId });
    if (!claimed) continue;
    const actor = r.autoApplyBy ? await loadAccessContext(r.autoApplyBy, r.organizationId, dbx) : null;
    if (
      !actor ||
      !hasPermission(actor, "clock.manage") ||
      !hasPermission(actor, "team.manage") ||
      (actor.establishmentIds !== null && !actor.establishmentIds.includes(r.establishmentId))
    ) {
      await writeAudit(dbx, {
        organizationId: r.organizationId,
        userId: null,
        action: "clock.auto_apply_skipped",
        entityType: "establishment",
        entityId: r.establishmentId,
        after: { day, reason: "droits de la personne qui a activé le report" },
      });
      continue;
    }
    try {
      const res = await applyToPlanning(actor, r.establishmentId, day, now, dbx);
      establishments++;
      applied += res.applied;
    } catch (e) {
      console.error("[pointeuse:report-auto]", e);
    }
  }
  return { establishments, applied };
}
