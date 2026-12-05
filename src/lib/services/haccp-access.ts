/**
 * Code HACCP de l'établissement (v0.192) : un seul code, fixé par le responsable, ouvre l'HACCP sur les tablettes
 * et téléphones appairés de cet établissement, sans choisir de salarié ni ouvrir de compte.
 *
 * - Seule l'empreinte du code est en base (argon2, comme les mots de passe).
 * - 8 erreurs de suite bloquent le code 10 minutes pour tout l'établissement (essai compté avant la vérification).
 * - Changer ou supprimer le code referme aussitôt les appareils ouverts avec l'ancien.
 * - Les enregistrements faits ainsi sont signés par l'appareil (« Tablette HACCP · Cuisine »), jamais par un salarié.
 */
import { randomBytes } from "node:crypto";
import { and, eq, isNull, lte, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { writeAudit } from "./audit";
import { hashPassword, verifyPassword } from "./auth";
import { requireEstablishment } from "./scope";

export class HaccpCodeError extends Error {}
type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

export const HACCP_CODE_MAX_FAILURES = 8;
export const HACCP_CODE_LOCK_MINUTES = 10;
/** Codes trop faciles à deviner, refusés. */
const WEAK = new Set(["0000", "1111", "2222", "3333", "4444", "5555", "6666", "7777", "8888", "9999", "1234", "4321", "123456", "654321", "000000", "111111", "12345678"]);

export const haccpCodeSchema = z.string().trim()
  .regex(/^\d{4,8}$/, "Le code fait de 4 à 8 chiffres.")
  .refine((v) => !WEAK.has(v), "Code trop facile à deviner (1234, 0000…) : choisissez-en un autre.");

/** État du code d'un établissement, pour l'écran de réglage (jamais le code lui-même). */
export async function haccpCodeStatus(ctx: AccessContext, establishmentId: string, now: Date = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const [row] = await dbx.select({ updatedAt: schema.haccpAccessCodes.updatedAt, lockedUntil: schema.haccpAccessCodes.lockedUntil, by: schema.users.displayName })
    .from(schema.haccpAccessCodes).leftJoin(schema.users, eq(schema.users.id, schema.haccpAccessCodes.updatedBy))
    .where(and(eq(schema.haccpAccessCodes.establishmentId, establishmentId), eq(schema.haccpAccessCodes.organizationId, ctx.organizationId)));
  if (!row) return { set: false as const };
  return { set: true as const, updatedAt: row.updatedAt, updatedByName: row.by, lockedUntil: row.lockedUntil && row.lockedUntil > now ? row.lockedUntil : null };
}

/** Referme les appareils HACCP ouverts avec le code de l'établissement (changement ou suppression du code). */
async function closeCodeSessions(tx: DB | Tx, organizationId: string, establishmentId: string) {
  await tx.update(schema.tabletDevices).set({ operatorTokenHash: null, operatorUntil: null })
    .where(and(eq(schema.tabletDevices.organizationId, organizationId), eq(schema.tabletDevices.establishmentId, establishmentId),
      eq(schema.tabletDevices.mode, "haccp"), isNull(schema.tabletDevices.operatorEmployeeId)));
}

/** Fixe ou change le code HACCP de l'établissement. */
export async function setHaccpCode(ctx: AccessContext, establishmentId: string, pin: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const code = haccpCodeSchema.parse(pin);
  const pinHash = await hashPassword(code);
  await dbx.transaction(async (tx) => {
    const [before] = await tx.select({ id: schema.haccpAccessCodes.establishmentId }).from(schema.haccpAccessCodes)
      .where(and(eq(schema.haccpAccessCodes.establishmentId, establishmentId), eq(schema.haccpAccessCodes.organizationId, ctx.organizationId)));
    await tx.insert(schema.haccpAccessCodes).values({ establishmentId, organizationId: ctx.organizationId, pinHash, updatedBy: ctx.userId })
      .onConflictDoUpdate({ target: schema.haccpAccessCodes.establishmentId, set: { pinHash, failedAttempts: 0, lockedUntil: null, updatedBy: ctx.userId, updatedAt: new Date() } });
    if (before) await closeCodeSessions(tx, ctx.organizationId, establishmentId);
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: before ? "haccp.code_changed" : "haccp.code_set", entityType: "establishment", entityId: establishmentId });
  });
}

/** Supprime le code : les tablettes HACCP reviennent à l'identification de chaque salarié par son propre code. */
export async function removeHaccpCode(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  await dbx.transaction(async (tx) => {
    const del = await tx.delete(schema.haccpAccessCodes)
      .where(and(eq(schema.haccpAccessCodes.establishmentId, establishmentId), eq(schema.haccpAccessCodes.organizationId, ctx.organizationId)))
      .returning({ id: schema.haccpAccessCodes.establishmentId });
    if (!del.length) throw new HaccpCodeError("Aucun code n'est fixé pour cet établissement.");
    await closeCodeSessions(tx, ctx.organizationId, establishmentId);
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "haccp.code_removed", entityType: "establishment", entityId: establishmentId });
  });
}

/** Un code est-il fixé pour l'établissement ? (côté appareil, sans compte) */
export async function hasHaccpCode(organizationId: string, establishmentId: string, dbx: DB = defaultDb) {
  const [row] = await dbx.select({ id: schema.haccpAccessCodes.establishmentId }).from(schema.haccpAccessCodes)
    .where(and(eq(schema.haccpAccessCodes.establishmentId, establishmentId), eq(schema.haccpAccessCodes.organizationId, organizationId)));
  return !!row;
}

/**
 * Vérifie le code tapé sur l'appareil. L'essai est compté de façon atomique AVANT la vérification (des appuis simultanés
 * ne lisent pas tous le même compteur) ; le bon code remet le compteur à zéro.
 */
export async function verifyHaccpCode(organizationId: string, establishmentId: string, pin: string, now: Date = new Date(), dbx: DB = defaultDb) {
  const t = schema.haccpAccessCodes;
  const lockUntil = new Date(now.getTime() + HACCP_CODE_LOCK_MINUTES * 60_000);
  const minutesLeft = (until: Date) => Math.max(1, Math.ceil((until.getTime() - now.getTime()) / 60_000));
  const reachesLimit = sql`${t.failedAttempts} + 1 >= ${HACCP_CODE_MAX_FAILURES}`;
  const [row] = await dbx.update(t).set({
    failedAttempts: sql`CASE WHEN ${reachesLimit} THEN 0 ELSE ${t.failedAttempts} + 1 END`,
    lockedUntil: sql`CASE WHEN ${reachesLimit} THEN ${lockUntil.toISOString()}::timestamptz ELSE ${t.lockedUntil} END`,
  }).where(and(eq(t.establishmentId, establishmentId), eq(t.organizationId, organizationId), or(isNull(t.lockedUntil), lte(t.lockedUntil, now))))
    .returning({ pinHash: t.pinHash, lockedUntil: t.lockedUntil });
  if (!row) {
    const [cur] = await dbx.select({ lockedUntil: t.lockedUntil }).from(t).where(and(eq(t.establishmentId, establishmentId), eq(t.organizationId, organizationId)));
    if (!cur) throw new HaccpCodeError("Aucun code HACCP n'est fixé pour cet établissement : demandez à votre responsable.");
    throw new HaccpCodeError(`Trop d'erreurs : réessayez dans ${minutesLeft(cur.lockedUntil && cur.lockedUntil > now ? cur.lockedUntil : lockUntil)} min.`);
  }
  if (!(await verifyPassword(row.pinHash, pin.trim()))) {
    const locked = !!row.lockedUntil && row.lockedUntil > now;
    throw new HaccpCodeError(locked ? `Code incorrect. Accès bloqué ${HACCP_CODE_LOCK_MINUTES} minutes.` : "Code incorrect.");
  }
  await dbx.update(t).set({ failedAttempts: 0, lockedUntil: null }).where(and(eq(t.establishmentId, establishmentId), eq(t.organizationId, organizationId)));
}

/**
 * Compte technique de l'appareil, qui signe ses enregistrements HACCP : jamais de connexion possible
 * (mot de passe aléatoire jeté, compte désactivé), rattaché à l'organisation de l'appareil.
 */
export async function ensureDeviceUser(device: { id: string; name: string; organizationId: string; serviceUserId: string | null }, dbx: DB | Tx = defaultDb): Promise<string> {
  const displayName = `Tablette HACCP · ${device.name}`;
  if (device.serviceUserId) {
    await dbx.update(schema.users).set({ displayName }).where(eq(schema.users.id, device.serviceUserId));
    return device.serviceUserId;
  }
  const [u] = await dbx.insert(schema.users).values({
    email: `appareil-${device.id}@tablettes.altair.invalid`, displayName, passwordHash: await hashPassword(randomBytes(32).toString("base64url")),
    disabledAt: new Date(), createdByOrganizationId: device.organizationId,
  }).returning({ id: schema.users.id });
  await dbx.update(schema.tabletDevices).set({ serviceUserId: u!.id }).where(eq(schema.tabletDevices.id, device.id));
  return u!.id;
}
