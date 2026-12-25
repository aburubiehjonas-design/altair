/**
 * Pointeuse (module « Pointeuse », phase 4) : borne partagée où chaque salarié pointe en signant (code PIN retiré, v0.598),
 * présences du jour, écarts avec le planning, corrections tracées et report des heures dans le planning.
 * L'heure d'un pointage en ligne est celle du serveur ; hors ligne, celle de l'appareil, marquée « à valider ».
 */
import { lirePreuve, rangerPreuve } from "@/lib/services/team/preuves-pointage";
import { chacun } from "@/lib/ops/chacun";
import { pluriel } from "@/lib/format/pluriel";
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { and, asc, desc, eq, exists, gte, inArray, isNotNull, isNull, lte, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { expectedShift } from "@/lib/services/team/expected-shifts";
import { withoutTenant } from "@/lib/db/tenant";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import {
  CLOCK_KINDS,
  OFFLINE_MAX_AGE_HOURS,
  allowedNext,
  MISSING_OUT,
  buildSessions,
  compareWithPlan,
  parisCandidates,
  parisHHMM,
  planGaps,
  plannedMinutes,
  serviceDay,
  punchDayCandidates,
  resolvePunchDay,
  sessionRange,
  stateAfter,
  stillWorking,
  workedMinutes,
  type ClockKind,
} from "@/lib/team/clock";
import { assignSessions, shiftRange } from "@/lib/team/emargement";
import { assertNotAssistance } from "@/lib/services/core/assistance-guard";
import { writeAudit } from "@/lib/services/core/audit";
import { dejaSaisi } from "@/lib/services/core/double-geste";
import { validateShift } from "@/lib/services/team/planning-validation";
import { requireEstablishment } from "@/lib/services/core/scope";
import { listUserOrganizations, loadAccessContext } from "@/lib/services/core/access";
import { sniffMime } from "@/lib/services/team/employee-space";
import {
  GEOFENCE_DEFAULT_RADIUS_M,
  GEOFENCE_MAX_RADIUS_M,
  GEOFENCE_MIN_RADIUS_M,
  checkGeofence,
  validLatLng,
  type GeoZone,
} from "@/lib/team/geofence";
import { assertPeriodOpen, closedMonthsIn } from "@/lib/services/finance/period-guard";
import { DomainError } from "@/lib/errors";
import { isCalendarDay } from "@/lib/format/date-heure";
import { motifSaisi } from "@/lib/format/motif";

export class ClockError extends DomainError {}

const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date incomplète : choisissez le jour, le mois et l'année.")
  .refine(isCalendarDay, "Date incomplète : choisissez le jour, le mois et l'année.");
const kindSchema = z.enum(CLOCK_KINDS, { message: "Type de pointage invalide" });
const fullName = (e: { firstName: string; lastName: string; birthName: string }) =>
  `${e.firstName} ${e.lastName || e.birthName}`.trim();

async function loadEmployee(ctx: AccessContext, employeeId: string, dbx: DB) {
  if (!isUuid(employeeId)) throw new ClockError("Salarié introuvable.", { code: "introuvable" });
  const [e] = await dbx
    .select()
    .from(schema.employees)
    .where(and(eq(schema.employees.id, employeeId), eq(schema.employees.organizationId, ctx.organizationId)));
  if (!e) throw new ClockError("Salarié introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, e.establishmentId, dbx);
  return e;
}

/**
 * Salarié qui pointe dans cet établissement : le sien, ou celui où il est prêté (shift ce jour-là ou la veille, même
 * société). L'accès vérifié est celui de l'établissement où l'on pointe : la tablette d'un restaurant n'a pas accès au
 * restaurant de rattachement d'un salarié prêté (avant : « établissement non autorisé » au moment de pointer).
 */
async function loadPuncher(ctx: AccessContext, employeeId: string, establishmentId: string, at: Date, dbx: DB) {
  await requireEstablishment(ctx, establishmentId, dbx);
  if (!isUuid(employeeId)) throw new ClockError("Salarié introuvable.", { code: "introuvable" });
  const [e] = await dbx
    .select()
    .from(schema.employees)
    .where(and(eq(schema.employees.id, employeeId), eq(schema.employees.organizationId, ctx.organizationId)));
  if (!e) throw new ClockError("Salarié introuvable.", { code: "introuvable" });
  if (
    e.archivedAt ||
    (e.establishmentId !== establishmentId && !(await hasLoanShift(ctx, e.id, establishmentId, at, dbx)))
  )
    throw new ClockError("Ce salarié ne pointe pas dans cet établissement.");
  return e;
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

const punchSchema = z.object({
  establishmentId: z.string().uuid("Établissement invalide"),
  employeeId: z.string().uuid("Salarié invalide"),
  kind: kindSchema,
});
type PunchSource = "borne" | "qr" | "telephone";
const PUNCH_AUDIT: Record<PunchSource, string> = {
  borne: "clock.punch",
  qr: "clock.punch_qr",
  telephone: "clock.punch_phone",
};
type Proof = { data: Buffer; mime: string };
/**
 * Pointage et preuves (signature, photo) ensemble ou pas du tout : enregistrés l'un après l'autre, une panne entre les deux
 * laissait un pointage sans signature, annoncé « rien n'a été enregistré » (appli Pointeuse, tour 9). Les preuves de plus
 * de 31 jours sont effacées par le planificateur (`purgeExpiredPunchProofs`), plus à chaque pointage.
 */
async function record(
  ctx: AccessContext,
  e: typeof schema.employees.$inferSelect,
  establishmentId: string,
  kind: ClockKind,
  now: Date,
  dbx: DB,
  source: PunchSource,
  proofs: { signature: Proof; photo?: Proof | null; photoMissing?: boolean },
  geo: { distanceM: number; accuracyM: number } | null = null,
  mealTaken: boolean | null = null,
) {
  const day = await punchDay(ctx, establishmentId, e.id, now, kind, dbx);
  // Mois clos (FIN-004) : la nuit du 1er, la journée de service peut encore appartenir au mois clôturé.
  await assertPeriodOpen(dbx, ctx.organizationId, establishmentId, day, (m) => new ClockError(m));
  // Fichiers rangés avant la transaction (C12-010) : s'ils ne passent pas, rien n'est enregistré et la borne le dit.
  const id = randomUUID();
  const signature = await rangerPreuve("signature", ctx.organizationId, id, proofs.signature);
  const photo = proofs.photo ? await rangerPreuve("photo", ctx.organizationId, id, proofs.photo) : null;
  return dbx.transaction(async (tx) => {
    // Course au pointage (TEC-006) : verrou par salarié, puis relecture du dernier pointage DANS la transaction.
    // Deux appuis simultanés (borne + téléphone, réseau lent) passent l'un après l'autre : le second voit le premier.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`clock:${e.id}`}))`);
    const mine = await dayEvents(ctx, establishmentId, [day], tx, e.id);
    const last = (mine[mine.length - 1]?.kind ?? null) as ClockKind | null;
    if (!allowedNext(last).includes(kind))
      throw new ClockError("Ce pointage ne suit pas le précédent : actualisez la borne.");
    if (last && now.getTime() - mine[mine.length - 1]!.at.getTime() < 60_000)
      throw new ClockError("Pointage déjà enregistré il y a moins d'une minute.");
    const [row] = await tx
      .insert(schema.clockEvents)
      .values({
        id,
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
    const proof = { eventId: row!.id, organizationId: ctx.organizationId };
    await tx.insert(schema.clockEventSignatures).values({ ...proof, ...signature });
    if (photo) await tx.insert(schema.clockEventPhotos).values({ ...proof, ...photo });
    if (proofs.photoMissing)
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "clock.photo_missing",
        entityType: "clock_event",
        entityId: row!.id,
        after: { employeeId: e.id, kind, reason: "photo tirée au sort mais absente" },
      });
    return { id: row!.id, firstName: e.firstName, kind, time: parisHHMM(now) };
  });
}

/** Le salarié a-t-il un shift (prêt) dans cet établissement le jour de service de `now` ou la veille (nuit) ? */
async function hasLoanShift(ctx: AccessContext, employeeId: string, establishmentId: string, now: Date, dbx: DB) {
  const days = [...new Set(punchDayCandidates(now))];
  const [r] = await dbx
    .select({ id: schema.shifts.id })
    .from(schema.shifts)
    .where(
      and(
        eq(schema.shifts.organizationId, ctx.organizationId),
        eq(schema.shifts.employeeId, employeeId),
        eq(schema.shifts.establishmentId, establishmentId),
        inArray(schema.shifts.date, days),
      ),
    )
    .limit(1);
  return !!r;
}

/**
 * Audit RH du 21/12 (RH-19, K-668) : fiche salarié du compte connecté qui peut pointer dans cet établissement depuis son
 * téléphone : sa fiche de rattachement, ou une fiche prêtée (shift ce jour-là dans cet établissement, même société, la
 * règle de la borne). Null sinon.
 */
async function myEmployeeFor(ctx: AccessContext, establishmentId: string, now: Date, dbx: DB) {
  const mine = await dbx
    .select()
    .from(schema.employees)
    .where(
      and(
        eq(schema.employees.organizationId, ctx.organizationId),
        eq(schema.employees.userId, ctx.userId),
        isNull(schema.employees.archivedAt),
      ),
    );
  const home = mine.find((e) => e.establishmentId === establishmentId);
  if (home) return { e: home, loan: false };
  for (const e of mine) if (await hasLoanShift(ctx, e.id, establishmentId, now, dbx)) return { e, loan: true };
  return null;
}

/** Pointage à la borne : signature obligatoire (photo selon le réglage), heure du serveur. Plus de code PIN (RHP-11, v0.598). */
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
  const e = await loadPuncher(ctx, v.employeeId, v.establishmentId, now, dbx);
  // Sans code (borne « shifts du jour », v0.176) : la signature fait preuve. La photo dépend du réglage de l'établissement
  // (v0.412, audit RH-002) : la CNIL juge excessive une photo systématique, elle n'est exigée qu'en mode « toujours ».
  // A-28 (v0.560) : en mode « hasard », le serveur refait le tirage ; une photo tirée mais absente (caméra en panne,
  // tablette modifiée) n'empêche pas de pointer mais reste écrite dans le journal du pointage.
  let photoMissing = false;
  if (!sign) throw new ClockError("Signature obligatoire pour pointer.");
  const mode = await readPhotoMode(ctx.organizationId, v.establishmentId, dbx);
  if (!shot && mode === "toujours") throw new ClockError("Photo obligatoire pour pointer dans cet établissement.");
  if (!shot && mode === "hasard")
    photoMissing = await photoDrawn(ctx.organizationId, v.establishmentId, e.id, v.kind, dbx);
  const r = await record(
    ctx,
    e,
    v.establishmentId,
    v.kind,
    now,
    dbx,
    "borne",
    { signature: sign, photo: shot, photoMissing },
    null,
    v.kind === "out" && typeof extra.mealTaken === "boolean" ? extra.mealTaken : null,
  );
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
  const data = await lirePreuve("signature", ctx.organizationId, eventId, r.p.data);
  return data && { mime: r.p.mime, data };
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
  const data = await lirePreuve("photo", ctx.organizationId, eventId, r.p.data);
  return data && { mime: r.p.mime, data };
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
  now: Date = new Date(),
): Promise<boolean> {
  assertPermission(ctx, "clock.kiosk");
  const v = punchSchema.parse(input);
  const e = await loadPuncher(ctx, v.employeeId, v.establishmentId, now, dbx);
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
    const before = await readPhotoMode(ctx.organizationId, establishmentId, tx);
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
    const before = await qrSettings(ctx.organizationId, establishmentId, tx);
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
      before: { enabled: before?.enabled ?? false },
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

function qrTokenValid(secret: string, establishmentId: string, token: string, now: Date): boolean {
  const w = qrWindow(now);
  const given = Buffer.from(String(token).slice(0, 64));
  return Array.from({ length: QR_VALID_WINDOWS }, (_, i) => Buffer.from(qrSign(secret, establishmentId, w - i))).some(
    (b) => b.length === given.length && timingSafeEqual(b, given),
  );
}

/**
 * Salarié de deux sociétés qui scanne la borne de l'autre : ALTAIR répondait « pas activé dans cet établissement » (appli
 * Planning, tour 42). Renvoie la société de la borne, seulement avec un code valide, si la personne en est
 * membre et y a une fiche salarié.
 */
export async function qrOtherCompany(
  user: { id: string; organizationId: string },
  establishmentId: string,
  token: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
): Promise<string | null> {
  if (!isUuid(establishmentId)) return null;
  // Sans isolation : la borne est celle d'une autre société que celle liée à la requête ; rien n'en est montré.
  return withoutTenant(async () => {
    const [s] = await dbx
      .select()
      .from(schema.clockQrSettings)
      .where(eq(schema.clockQrSettings.establishmentId, establishmentId));
    if (!s?.enabled || s.organizationId === user.organizationId) return null;
    if (!qrTokenValid(s.secret, establishmentId, token, now)) return null;
    const [mine] = await dbx
      .select({ id: schema.employees.id })
      .from(schema.employees)
      .where(and(eq(schema.employees.organizationId, s.organizationId), eq(schema.employees.userId, user.id)))
      .limit(1);
    if (!mine) return null;
    return (await listUserOrganizations(user.id, dbx)).some((o) => o.id === s.organizationId) ? s.organizationId : null;
  });
}

/** Vérifie le code scanné et retrouve la fiche salarié du compte connecté dans cet établissement. */
async function qrContext(ctx: AccessContext, establishmentId: string, token: string, now: Date, dbx: DB) {
  assertPermission(ctx, "self.view");
  if (!isUuid(establishmentId)) throw new ClockError("QR code inconnu : scannez celui de la borne.");
  const s = await qrSettings(ctx.organizationId, establishmentId, dbx);
  if (!s?.enabled) throw new ClockError("Le pointage par QR code n'est pas activé dans cet établissement.");
  if (!qrTokenValid(s.secret, establishmentId, token, now))
    throw new ClockError("Ce QR code a expiré : scannez à nouveau celui de la borne.");
  // Même règle que la borne et le téléphone : sa fiche, ou une fiche prêtée ici ce jour-là.
  const found = await myEmployeeFor(ctx, establishmentId, now, dbx);
  if (!found)
    throw new ClockError(
      "Votre compte n'est relié à aucune fiche salarié de cet établissement, et vous n'y avez pas de shift aujourd'hui : voyez votre responsable.",
    );
  const [est] = await dbx
    .select({ name: schema.establishments.name })
    .from(schema.establishments)
    .where(eq(schema.establishments.id, establishmentId));
  return { e: found.e, establishmentName: est?.name ?? "" };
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
  assertNotAssistance((m) => new ClockError(m));
  const v = qrPunchSchema.parse(input);
  // RH-08 (v0.542) : comme à la borne, la signature au doigt fait preuve du pointage.
  const sign = punchSignature(signature);
  if (!sign) throw new ClockError("Signature obligatoire pour pointer.");
  const { e } = await qrContext(ctx, v.establishmentId, v.token, now, dbx);
  // Le compte du salarié n'a pas forcément accès à l'établissement en gestion : la vérification porte sur sa fiche.
  return record({ ...ctx, establishmentIds: [v.establishmentId] }, e, v.establishmentId, v.kind, now, dbx, "qr", {
    signature: sign,
  });
}

const offlineSchema = z.object({
  establishmentId: z.string().uuid(),
  employeeId: z.string().uuid(),
  kind: kindSchema,
  at: z.string().datetime({ offset: true, message: "Heure incomplète : écrivez-la comme 14:30." }),
  /** « J'ai pris mon repas sur place », coché au départ : gardé hors ligne avec le pointage. */
  mealTaken: z.boolean().nullish(),
});

/** Retard possible d'un envoi resté en suspens, que l'appareil a entre-temps gardé hors ligne. */
const LATE_DELIVERY_MS = 5 * 60_000;

/**
 * Pointage gardé hors ligne puis envoyé : heure de l'appareil (bornée : pas dans le futur, pas plus ancien que
 * OFFLINE_MAX_AGE_HOURS), période ouverte, doublon ignoré (voir plus bas), enregistré « à valider ».
 */
async function recordOfflineEvent(
  ctx: AccessContext,
  e: { id: string },
  establishmentId: string,
  kind: ClockKind,
  at: Date,
  now: Date,
  dbx: DB,
  sign: { data: Buffer; mime: string } | null,
  extra: Record<string, unknown>,
  mealTaken: boolean | null = null,
) {
  if (Number.isNaN(at.getTime())) throw new ClockError("Heure incomplète : écrivez-la comme 14:30.");
  if (at.getTime() > now.getTime() + 2 * 60_000)
    throw new ClockError("Heure du pointage dans le futur : vérifiez l'heure de l'appareil.");
  if (now.getTime() - at.getTime() > OFFLINE_MAX_AGE_HOURS * 3600_000)
    throw new ClockError("Pointage hors ligne trop ancien : à saisir par le responsable.");
  const day = await punchDay(ctx, establishmentId, e.id, at, kind, dbx);
  await assertPeriodOpen(dbx, ctx.organizationId, establishmentId, day, (m) => new ClockError(m));
  return dbx.transaction(async (tx) => {
    // Même verrou par salarié qu'en ligne : deux envois simultanés de la file ne créent pas deux pointages.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`clock:${e.id}`}))`);
    const near = await tx
      .select({ id: schema.clockEvents.id, kind: schema.clockEvents.kind, at: schema.clockEvents.at })
      .from(schema.clockEvents)
      .where(
        and(
          eq(schema.clockEvents.employeeId, e.id),
          gte(schema.clockEvents.at, new Date(at.getTime() - 2 * 60_000)),
          lte(schema.clockEvents.at, new Date(at.getTime() + LATE_DELIVERY_MS)),
          ne(schema.clockEvents.status, "annule"),
        ),
      )
      .orderBy(asc(schema.clockEvents.at));
    // RH-06 : le serveur a pu enregistrer sans répondre ; l'appareil renvoie alors le même pointage. Même salarié, même
    // type, à 2 minutes près = doublon. Wi-Fi sans internet (v0.876) : le premier envoi peut arriver plusieurs minutes
    // après le geste, à l'heure du serveur ; c'est le même geste si aucun autre pointage ne les sépare.
    const dup =
      near.find((x) => x.kind === kind && Math.abs(x.at.getTime() - at.getTime()) <= 2 * 60_000) ??
      near
        .filter((x) => x.at > at)
        .slice(0, 1)
        .find((x) => x.kind === kind);
    if (dup) return { id: dup.id, duplicate: true };
    const [row] = await tx
      .insert(schema.clockEvents)
      .values({
        organizationId: ctx.organizationId,
        establishmentId,
        employeeId: e.id,
        kind,
        at,
        day,
        source: "hors_ligne",
        status: "a_valider",
        createdBy: ctx.userId,
        mealTaken: kind === "out" ? mealTaken : null,
      })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "clock.punch_offline",
      entityType: "clock_event",
      entityId: row!.id,
      after: { employeeId: e.id, kind, at: at.toISOString(), signature: !!sign, ...extra },
    });
    if (sign)
      await tx
        .insert(schema.clockEventSignatures)
        .values({ eventId: row!.id, organizationId: ctx.organizationId, ...sign });
    return { id: row!.id, duplicate: false };
  });
}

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
  const at = new Date(v.at);
  // Salarié prêté : le shift du jour du geste, pas du jour où la tablette retrouve le réseau.
  const e = await loadPuncher(ctx, v.employeeId, v.establishmentId, at, dbx);
  return recordOfflineEvent(
    ctx,
    e,
    v.establishmentId,
    v.kind as ClockKind,
    at,
    now,
    dbx,
    sign,
    {},
    v.mealTaken ?? null,
  );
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
        expectedShift(),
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
      const running = stillWorking(sessions, mineShifts, d, now);
      return {
        employee: { id: p.id, name: fullName(p), team: p.team },
        home: p.establishmentId,
        shifts: mineShifts.map((s) => ({
          id: s.id,
          startTime: s.startTime,
          endTime: s.endTime,
          breakMinutes: s.breakMinutes,
          validated: !!s.validatedAt,
          meals: s.meals,
          minutes: plannedMinutes(s),
        })),
        events,
        sessions,
        worked: workedMinutes(sessions),
        planned: mineShifts.reduce((t, s) => t + plannedMinutes(s), 0),
        // Pointé sans réseau : la personne est là, même si le responsable n'a pas encore accepté son pointage.
        state: stateAfter((valid[valid.length - 1]?.kind ?? null) as ClockKind | null),
        /** Service en cours : le départ n'est pas encore attendu, il n'est donc pas « à regarder ». */
        running,
        issues: [
          ...issues.filter((i) => !running || i !== MISSING_OUT),
          ...(pending && !sessions.length ? [] : gaps),
          ...(pending ? [`${pluriel(pending, "pointage")} hors ligne à valider`] : []),
        ],
        /** Ce qui empêche un report automatique : pointages incohérents ou en attente (pas les simples écarts). */
        blocking: [...issues, ...(pending ? [`${pluriel(pending, "pointage")} hors ligne à valider`] : [])],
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
    // Salariés prêtés compris : un oubli de pointage se corrige là où ils ont travaillé.
    employees: [
      ...staff.map((s) => ({ id: s.id, name: fullName(s) })),
      ...rows
        // Parti depuis (AP-111) : son départ oublié se corrige encore, même un jour sans shift.
        .filter((r) => (r.shifts.length || r.home === establishmentId) && !staff.some((s) => s.id === r.employee.id))
        .map((r) => ({ id: r.employee.id, name: r.employee.name })),
    ],
  };
}

/** Semaine : minutes pointées et prévues par salarié et par jour (journées de service). */
export async function weekBoard(
  ctx: AccessContext,
  establishmentId: string,
  monday: string,
  dbx: DB = defaultDb,
  now: Date = new Date(),
) {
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
        ne(schema.clockEvents.status, "annule"),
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
        expectedShift(),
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
        const valid = ev.filter((e) => e.employeeId === p.id && e.day === day);
        const counted = valid.filter((e) => e.status === "ok");
        const { sessions } = buildSessions(counted.map((e) => ({ kind: e.kind as ClockKind, at: e.at })));
        const mine = shifts.filter((s) => s.employeeId === p.id && s.date === day);
        const planned = mine.reduce((t, s) => t + plannedMinutes(s), 0);
        return {
          day,
          worked: workedMinutes(sessions),
          planned,
          running: stillWorking(sessions, mine, day, now),
          /** Pointages hors ligne pas encore acceptés : hors du compte, et la journée n'est ni vide ni sans départ (AP-110). */
          pending: valid.length - counted.length,
        };
      });
      // Le service en cours n'est pas encore compté ; un vrai départ oublié laisse le total inconnu.
      const worked = cells.some((c) => c.worked === null && !c.running)
        ? null
        : cells.reduce((t, c) => t + (c.worked ?? 0), 0);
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
  if (!isUuid(id)) throw new ClockError("Pointage introuvable.", { code: "introuvable" });
  const [e] = await dbx
    .select()
    .from(schema.clockEvents)
    .where(and(eq(schema.clockEvents.id, id), eq(schema.clockEvents.organizationId, ctx.organizationId)));
  if (!e) throw new ClockError("Pointage introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, e.establishmentId, dbx);
  return e;
}

const manualSchema = z.object({
  employeeId: z.string().uuid("Salarié obligatoire"),
  /** Établissement où le salarié a travaillé (salarié prêté) ; par défaut, le sien. */
  establishmentId: z.string().uuid("Établissement invalide").optional(),
  kind: kindSchema,
  day: isoDate,
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Heure au format HH:MM"),
  reason: z.string().trim().min(3, "Motif obligatoire (3 caractères au moins)").max(300),
  /** Nuit du passage à l'heure d'hiver : la 1re (été, avant) ou la 2e (hiver, après) fois. */
  dst: z.enum(["ete", "hiver"]).optional(),
});

/**
 * Heure de Paris d'une journée de service (avant 5 h, le lendemain calendaire). RHP-23 (v0.598) : la nuit du changement
 * d'heure, une heure qui n'existe pas est refusée, et une heure vécue deux fois demande de dire laquelle.
 */
function parisInstant(day: string, hhmm: string, dst?: "ete" | "hiver"): Date {
  const c = parisCandidates(day, hhmm);
  if (!c.length)
    throw new ClockError(`${hhmm} n'existe pas cette nuit-là (passage à l'heure d'été : de 2 h on passe à 3 h).`);
  if (c.length === 2 && !dst)
    throw new ClockError(
      `Heure ambiguë : cette nuit-là, ${hhmm} a lieu deux fois (changement d'heure). Précisez « avant » ou « après » le changement.`,
    );
  return c.length === 2 && dst === "hiver" ? c[1]! : c[0]!;
}

/**
 * Où enregistrer un pointage saisi à la main. Salarié prêté : dans l'établissement demandé, s'il y a un shift ce jour-là
 * (sinon ses heures partiraient dans son restaurant habituel et sa journée resterait « sans pointage » là où il a travaillé).
 */
async function manualTarget(
  ctx: AccessContext,
  v: { employeeId: string; establishmentId?: string; day: string },
  dbx: DB,
) {
  if (v.establishmentId) {
    await requireEstablishment(ctx, v.establishmentId, dbx);
    const [e] = await dbx
      .select()
      .from(schema.employees)
      .where(and(eq(schema.employees.id, v.employeeId), eq(schema.employees.organizationId, ctx.organizationId)));
    if (!e) throw new ClockError("Salarié introuvable.", { code: "introuvable" });
    if (e.establishmentId === v.establishmentId) return { e, establishmentId: v.establishmentId };
    const [loan] = await dbx
      .select({ id: schema.shifts.id })
      .from(schema.shifts)
      .where(
        and(
          eq(schema.shifts.organizationId, ctx.organizationId),
          eq(schema.shifts.employeeId, e.id),
          eq(schema.shifts.establishmentId, v.establishmentId),
          eq(schema.shifts.date, v.day),
        ),
      )
      .limit(1);
    if (!loan) throw new ClockError("Ce salarié n'a pas de shift dans cet établissement ce jour-là.");
    return { e, establishmentId: v.establishmentId };
  }
  const e = await loadEmployee(ctx, v.employeeId, dbx);
  return { e, establishmentId: e.establishmentId };
}

/**
 * Pointage changé après la validation des heures (AP-104) : elles ne bougent pas toutes seules, le responsable doit le savoir.
 * Avant, un pointage hors ligne accepté le lendemain du report automatique ne changeait rien, sans un mot.
 */
export async function validatedHoursNotice(
  ctx: AccessContext,
  e: { employeeId: string; establishmentId: string; day: string },
  dbx: DB = defaultDb,
): Promise<string> {
  assertPermission(ctx, "clock.manage");
  const [s] = await dbx
    .select({ id: schema.shifts.id })
    .from(schema.shifts)
    .where(
      and(
        eq(schema.shifts.organizationId, ctx.organizationId),
        eq(schema.shifts.establishmentId, e.establishmentId),
        eq(schema.shifts.employeeId, e.employeeId),
        eq(schema.shifts.date, e.day),
        isNotNull(schema.shifts.validatedAt),
      ),
    )
    .limit(1);
  return s
    ? " Les heures de cette journée sont déjà validées et n'ont pas changé : rouvrez le shift dans Émargement pour les reprendre."
    : "";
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
  const { e, establishmentId } = await manualTarget(ctx, v, dbx);
  const at = parisInstant(v.day, v.time, v.dst);
  if (at > now) throw new ClockError("Un pointage ne se saisit pas à l'avance.");
  // Mois clos (FIN-004) : les pointages d'un mois clôturé ne bougent plus (ils comptent dans sa masse salariale).
  await assertPeriodOpen(dbx, ctx.organizationId, establishmentId, v.day, (m) => new ClockError(m));
  return dbx.transaction(async (tx) => {
    const saisie = {
      organizationId: ctx.organizationId,
      establishmentId,
      employeeId: e.id,
      kind: v.kind,
      at,
      day: v.day,
      source: "manuel",
      status: "ok",
      reason: v.reason,
      createdBy: ctx.userId,
    };
    const deja = await dejaSaisi(tx, schema.clockEvents, `clock:${e.id}`, saisie);
    if (deja) return deja;
    const [row] = await tx
      .insert(schema.clockEvents)
      .values({
        ...saisie,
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
  const r = motifSaisi(reason);
  if (r.length < 3) throw new ClockError("Motif obligatoire (3 caractères au moins).");
  await dbx.transaction(async (tx) => {
    const [row] = await tx
      .update(schema.clockEvents)
      .set({ status: "annule", cancelReason: r.slice(0, 300), reviewedBy: ctx.userId, reviewedAt: now })
      .where(and(eq(schema.clockEvents.id, id), ne(schema.clockEvents.status, "annule")))
      .returning();
    if (!row) throw new ClockError("Pointage déjà annulé.");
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
  return before;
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
      .where(and(eq(schema.clockEvents.id, id), eq(schema.clockEvents.status, "a_valider")))
      .returning();
    if (!row) throw new ClockError("Ce pointage n'attend pas de validation.");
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
  return before;
}

/**
 * Journées où des pointages hors ligne attendent un accord, de la plus ancienne à la plus récente (AP-109). Celles d'un mois clos
 * n'y sont pas : elles ne peuvent plus être acceptées.
 */
export async function pendingPunchDays(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "clock.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const CE = schema.clockEvents;
  const days = await dbx
    .select({ day: CE.day, count: sql<number>`count(*)::int` })
    .from(CE)
    .where(
      and(
        eq(CE.organizationId, ctx.organizationId),
        eq(CE.establishmentId, establishmentId),
        eq(CE.status, "a_valider"),
      ),
    )
    .groupBy(CE.day)
    .orderBy(asc(CE.day));
  if (!days.length) return days;
  const closed = await closedMonthsIn(
    dbx,
    ctx.organizationId,
    establishmentId,
    days[0]!.day,
    days[days.length - 1]!.day,
  );
  return days.filter((d) => !closed.includes(d.day.slice(0, 7)));
}

/**
 * Accepte d'un coup les pointages hors ligne d'une journée (AP-107). Une soirée sans réseau en laissait plusieurs dizaines à
 * accepter un par un. Renvoie aussi les salariés dont les heures du jour étaient déjà validées : elles n'ont pas changé.
 */
export async function approveDay(
  ctx: AccessContext,
  establishmentId: string,
  day: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "clock.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const d = isoDate.parse(day);
  await assertPeriodOpen(dbx, ctx.organizationId, establishmentId, d, (m) => new ClockError(m));
  const CE = schema.clockEvents,
    S = schema.shifts,
    E = schema.employees;
  const rows = await dbx.transaction(async (tx) => {
    const done = await tx
      .update(CE)
      .set({ status: "ok", reviewedBy: ctx.userId, reviewedAt: now })
      .where(
        and(
          eq(CE.organizationId, ctx.organizationId),
          eq(CE.establishmentId, establishmentId),
          eq(CE.day, d),
          eq(CE.status, "a_valider"),
        ),
      )
      .returning();
    for (const row of done)
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "clock.approve",
        entityType: "clock_event",
        entityId: row.id,
        before: { ...row, status: "a_valider", reviewedBy: null, reviewedAt: null },
        after: row,
      });
    return done;
  });
  if (!rows.length) throw new ClockError("Aucun pointage n'attend votre accord pour cette journée.");
  const already = await dbx
    .selectDistinct({ id: E.id, firstName: E.firstName, lastName: E.lastName, birthName: E.birthName })
    .from(S)
    .innerJoin(E, eq(E.id, S.employeeId))
    .where(
      and(
        eq(S.organizationId, ctx.organizationId),
        eq(S.establishmentId, establishmentId),
        eq(S.date, d),
        isNotNull(S.validatedAt),
        inArray(E.id, [...new Set(rows.map((r) => r.employeeId))]),
      ),
    );
  return { approved: rows.length, alreadyValidated: already.map(fullName) };
}

/**
 * Reporte les heures pointées dans le planning (heures réelles) pour les shifts non validés de la journée.
 * Un salarié n'est reporté que si sa journée est complète : toutes les périodes terminées, aucun pointage à valider ni
 * incohérence. Coupure : chaque service reçoit ses périodes ; un service jamais pointé reste à valider à la main.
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
    if (!r.sessions.length) {
      skipped.push(`${r.employee.name} : aucun pointage`);
      continue;
    }
    if (r.blocking.length || r.worked === null) {
      skipped.push(`${r.employee.name} : ${r.blocking[0] ?? "journée incomplète"}`);
      continue;
    }
    // Coupure : chaque service reçoit ses propres périodes. Une période à cheval sur deux services reste à la main.
    const { byShift } = assignSessions(r.shifts, r.sessions, now);
    const ranges = r.shifts.map(shiftRange);
    const astride = r.sessions.some((x) => {
      const w = sessionRange(x, 0);
      return ranges.filter((g) => w.start < g.end && w.end > g.start).length > 1;
    });
    if (astride) {
      skipped.push(`${r.employee.name} : une période pointée couvre deux services`);
      continue;
    }
    for (const s of open) {
      const mine = byShift.get(s.id) ?? [];
      if (!mine.length) {
        skipped.push(`${r.employee.name} : service de ${s.startTime} sans pointage`);
        continue;
      }
      const first = mine[0]!,
        last = mine[mine.length - 1]!;
      const span = Math.round((last.end!.getTime() - first.start.getTime()) / 60000);
      const worked = mine.reduce((t, x) => t + (x.workedMinutes ?? 0), 0);
      // Repas : ceux prévus sur le service, et au moins un si le salarié a coché son repas en partant, comme à l'émargement
      // (C02-068 : le report les remettait à zéro, et l'avantage en nature manquait à la paie).
      const ends = new Set(mine.map((x) => x.end!.getTime()));
      const ate = r.events.some(
        (e) => e.status === "ok" && e.kind === "out" && e.mealTaken === true && ends.has(e.at.getTime()),
      );
      try {
        await validateShift(
          ctx,
          s.id,
          {
            actualStart: parisHHMM(first.start),
            actualEnd: parisHHMM(last.end!),
            actualBreakMinutes: Math.max(0, span - worked),
            meals: ate ? Math.max(1, s.meals) : s.meals,
          },
          dbx,
        );
        applied++;
      } catch (e) {
        // Un service refusé (arrivée et départ à la même minute…) reste à la main, sans priver les autres du report (C02-069).
        if (!(e instanceof DomainError)) throw e;
        skipped.push(`${r.employee.name} : ${e.message}`);
      }
    }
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

/**
 * Le compte connecté peut-il pointer avec son téléphone, chez lui ou là où il est prêté aujourd'hui ? Une seule lecture : le
 * cadre de Mon espace la demande à chaque page pour l'onglet « Pointer », et lisait avant tous les pointages du jour.
 */
export async function phoneClockOpen(ctx: AccessContext, now: Date = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "self.view");
  const E = schema.employees,
    S = schema.shifts,
    Q = schema.clockQrSettings;
  const [r] = await dbx
    .select({ id: E.id })
    .from(E)
    .innerJoin(
      Q,
      and(
        eq(Q.organizationId, E.organizationId),
        eq(Q.phoneEnabled, true),
        or(
          eq(Q.establishmentId, E.establishmentId),
          exists(
            dbx
              .select({ one: sql`1` })
              .from(S)
              .where(
                and(
                  eq(S.organizationId, E.organizationId),
                  eq(S.employeeId, E.id),
                  eq(S.establishmentId, Q.establishmentId),
                  inArray(S.date, [...new Set(punchDayCandidates(now))]),
                ),
              ),
          ),
        ),
      ),
    )
    .where(and(eq(E.organizationId, ctx.organizationId), eq(E.userId, ctx.userId), isNull(E.archivedAt)))
    .limit(1);
  return !!r;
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
  const out = [];
  // Même journée et mêmes pointages que `record` : service de nuit fini après 5 h, pointages hors ligne en attente compris.
  // Sinon l'écran propose « Arrivée » et le serveur la refuse.
  const stateOf = async (employeeId: string, establishmentId: string) => {
    const scoped = { ...ctx, establishmentIds: [establishmentId] };
    const day = await punchDay(scoped, establishmentId, employeeId, now, null, dbx);
    const ev = await dayEvents(scoped, establishmentId, [day], dbx, employeeId);
    const last = (ev[ev.length - 1]?.kind ?? null) as ClockKind | null;
    return {
      state: stateAfter(last),
      next: allowedNext(last),
      since: ev.length ? parisHHMM(ev[ev.length - 1]!.at) : null,
      today: ev.map((x) => ({ kind: x.kind as ClockKind, time: parisHHMM(x.at), source: x.source })),
    };
  };
  for (const { e, est, st } of mine) {
    const settings = phoneSettingsOf(st);
    out.push({
      employeeId: e.id,
      firstName: e.firstName,
      establishmentId: e.establishmentId,
      establishmentName: est,
      phoneEnabled: settings.phoneEnabled,
      zone: settings.zone ? { radiusM: settings.zone.radiusM } : null,
      qrEnabled: st?.enabled ?? false,
      ...(await stateOf(e.id, e.establishmentId)),
      loan: false,
    });
  }
  // Audit RH du 21/12 (RH-19) : un salarié prêté pointe aussi par téléphone dans le restaurant où il a un shift ce jour-là.
  if (mine.length) {
    const homes = new Set(mine.map((m) => m.e.establishmentId));
    const loans = await dbx
      .selectDistinct({
        employeeId: schema.shifts.employeeId,
        establishmentId: schema.shifts.establishmentId,
        name: schema.establishments.name,
        st: schema.clockQrSettings,
      })
      .from(schema.shifts)
      .innerJoin(schema.establishments, eq(schema.establishments.id, schema.shifts.establishmentId))
      .leftJoin(schema.clockQrSettings, eq(schema.clockQrSettings.establishmentId, schema.shifts.establishmentId))
      .where(
        and(
          eq(schema.shifts.organizationId, ctx.organizationId),
          inArray(
            schema.shifts.employeeId,
            mine.map((m) => m.e.id),
          ),
          inArray(schema.shifts.date, [...new Set(punchDayCandidates(now))]),
        ),
      );
    for (const l of loans) {
      if (!l.employeeId || homes.has(l.establishmentId) || out.some((o) => o.establishmentId === l.establishmentId))
        continue;
      const me = mine.find((m) => m.e.id === l.employeeId)!.e;
      // Le shift existe seulement si le prêt est permis (même société, vérifié à la création du shift).
      if (!(await hasLoanShift(ctx, me.id, l.establishmentId, now, dbx))) continue;
      const settings = phoneSettingsOf(l.st);
      out.push({
        employeeId: me.id,
        firstName: me.firstName,
        establishmentId: l.establishmentId,
        establishmentName: l.name,
        phoneEnabled: settings.phoneEnabled,
        zone: settings.zone ? { radiusM: settings.zone.radiusM } : null,
        qrEnabled: l.st?.enabled ?? false,
        ...(await stateOf(me.id, l.establishmentId)),
        loan: true,
      });
    }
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
  assertNotAssistance((m) => new ClockError(m));
  assertPermission(ctx, "self.view");
  const v = phonePunchSchema.parse(input);
  const sign = punchSignature(signature);
  if (!sign) throw new ClockError("Signature obligatoire pour pointer.");
  const found = await myEmployeeFor(ctx, v.establishmentId, now, dbx);
  if (!found)
    throw new ClockError(
      "Votre compte n'est relié à aucune fiche salarié de cet établissement, et vous n'y avez pas de shift aujourd'hui : voyez votre responsable.",
    );
  const e = found.e;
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
  return record(
    { ...ctx, establishmentIds: [v.establishmentId] },
    e,
    v.establishmentId,
    v.kind,
    now,
    dbx,
    "telephone",
    { signature: sign },
    geo,
  );
}

const phoneOfflineSchema = phonePunchSchema.extend({
  at: z.string().datetime({ offset: true, message: "Heure incomplète : écrivez-la comme 14:30." }),
  /** Avance (+) ou retard (-) de l'heure d'ALTAIR sur celle du téléphone, mesuré à l'envoi. */
  ecartMs: z.number().finite().default(0),
});

/** En dessous, l'écart vient de la durée d'envoi : l'heure du téléphone est gardée telle quelle. */
const ECART_MIN_MS = 60_000;

/**
 * Audit performance PERF-17 (v0.643) : pointage du téléphone fait sans réseau, envoyé au retour du réseau. Mêmes
 * contrôles que `punchPhone` (fiche du salarié, téléphone activé, zone avec la position prise au moment du geste,
 * signature), mais heure du téléphone : enregistré « à valider » par un responsable, comme un pointage hors ligne de borne.
 */
export async function punchPhoneOffline(
  ctx: AccessContext,
  input: z.input<typeof phoneOfflineSchema>,
  now: Date = new Date(),
  dbx: DB = defaultDb,
  signature: Uint8Array | null = null,
) {
  assertNotAssistance((m) => new ClockError(m));
  assertPermission(ctx, "self.view");
  const v = phoneOfflineSchema.parse(input);
  const sign = punchSignature(signature);
  if (!sign) throw new ClockError("Signature obligatoire pour pointer.");
  // Téléphone mal réglé : en avance, son pointage était refusé (« dans le futur ») et perdu ; en retard, gardé à une
  // heure fausse. La borne corrigeait déjà la sienne (tour 58).
  const ecart = Math.abs(v.ecartMs) >= ECART_MIN_MS ? Math.round(v.ecartMs) : 0;
  const at = new Date(new Date(v.at).getTime() + ecart);
  // Salarié prêté : le shift du jour du geste, pas du jour où le téléphone retrouve le réseau.
  const found = await myEmployeeFor(ctx, v.establishmentId, at, dbx);
  if (!found)
    throw new ClockError(
      "Votre compte n'est relié à aucune fiche salarié de cet établissement, et vous n'y aviez pas de shift ce jour-là : voyez votre responsable.",
    );
  const e = found.e;
  const settings = phoneSettingsOf(await qrSettings(ctx.organizationId, v.establishmentId, dbx));
  if (!settings.phoneEnabled)
    throw new ClockError("Le pointage par téléphone n'est pas activé dans cet établissement : pointez sur la borne.");
  let geo: { distanceM: number; accuracyM: number } | null = null;
  if (settings.zone) {
    const verdict = checkGeofence(settings.zone, v.position);
    if (!verdict.ok) throw new ClockError(verdict.message);
    geo = { distanceM: verdict.distanceM, accuracyM: verdict.accuracyM };
  }
  return recordOfflineEvent(
    { ...ctx, establishmentIds: [v.establishmentId] },
    e,
    v.establishmentId,
    v.kind as ClockKind,
    at,
    now,
    dbx,
    sign,
    {
      via: "telephone",
      ...(geo ? { distanceM: geo.distanceM } : {}),
      ...(ecart ? { heureTelephone: v.at, ecartMs: ecart } : {}),
    },
  );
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
  const suite = chacun("report des pointages");
  for (const r of rows) {
    // Marquée faite après coup, réussie ou refusée : une erreur ne relance pas le report toutes les 15 minutes, mais un serveur
    // redémarré au milieu le reprend (C12-088, les heures du jour manquaient). Un service déjà reporté n'est pas refait.
    const marquer = () =>
      dbx
        .update(schema.clockQrSettings)
        .set({ autoAppliedDay: day })
        .where(
          and(
            eq(schema.clockQrSettings.establishmentId, r.establishmentId),
            or(isNull(schema.clockQrSettings.autoAppliedDay), sql`${schema.clockQrSettings.autoAppliedDay} < ${day}`),
          ),
        );
    try {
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
        await marquer();
        continue;
      }
      const res = await applyToPlanning(actor, r.establishmentId, day, now, dbx);
      establishments++;
      applied += res.applied;
    } catch (e) {
      // Refus normal (planning verrouillé…) : la personne le voit dans l'émargement. Une vraie erreur est signalée (C12-028).
      if (e instanceof DomainError) console.warn("[pointeuse:report-auto]", r.establishmentId, e.message);
      else suite.rater(`établissement ${r.establishmentId}`, e);
    }
    await marquer().catch((e) => suite.rater(`établissement ${r.establishmentId}, journée faite`, e));
  }
  suite.conclure();
  return { establishments, applied };
}
