import { lirePreuve } from "@/lib/services/team/preuves-pointage";
import { createHmac, randomBytes } from "node:crypto";
import { eq, and, lte, desc } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { type AccessContext, assertPermission, hasPermission } from "@/lib/auth/permissions";
import { type ClockKind } from "@/lib/team/clock";
import { pngIntact } from "@/lib/documents/drawn-signature";
import { photoCoupee } from "@/lib/images/photo-coupee";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { sniffMime } from "@/lib/services/team/employee-commun";
import {
  MAX_PUNCH_SIGNATURE,
  ClockError,
  isUuid,
  qrSettings,
  punchSchema,
  loadPuncher,
} from "@/lib/services/team/clock-commun";

/** Signature au doigt de la borne : image PNG reconnue par sa signature, 60 Ko au plus. null si absente. */
export function punchSignature(bytes: Uint8Array | null | undefined): { data: Buffer; mime: string } | null {
  if (!bytes || !bytes.length) return null;
  if (bytes.length > MAX_PUNCH_SIGNATURE) throw new ClockError("Signature trop lourde : 60 Ko au maximum.");
  if (sniffMime(bytes) !== "image/png") throw new ClockError("La signature doit être une image PNG.");
  if (!pngIntact(bytes)) throw new ClockError("Votre signature n'est pas bien arrivée. Signez encore une fois.");
  return { data: Buffer.from(bytes), mime: "image/png" };
}

/**
 * Pointage fait sans réseau : la personne est repartie, elle ne peut plus signer. Une signature abîmée ne fait donc pas perdre
 * l'heure : le pointage est gardé sans elle, à valider par le responsable, et le journal le dit (C12-134).
 */
export function offlinePunchSignature(bytes: Uint8Array | null | undefined) {
  const abimee = !!bytes?.length && sniffMime(bytes) === "image/png" && !pngIntact(bytes);
  return { sign: abimee ? null : punchSignature(bytes), abimee };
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
  if (photoCoupee(bytes)) throw new ClockError("La photo n'est pas bien arrivée. Reprenez-la.");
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
export async function photoDrawn(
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
  // Lu par la borne, et par la personne qui la règle sans l'ouvrir (C07-243).
  if (!hasPermission(ctx, "clock.manage")) assertPermission(ctx, "clock.kiosk");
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
