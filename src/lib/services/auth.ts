import { hash, verify } from "@node-rs/argon2";
import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { writeAudit } from "./audit";

export const MAX_FAILED_LOGINS = 5;
export const LOCK_MINUTES = 15;
export const MIN_PASSWORD_LENGTH = 12;

// Paramètres argon2id (OWASP Password Storage Cheat Sheet : m=19 MiB, t=2, p=1 minimum).
const ARGON = { memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

export function validatePasswordPolicy(pw: string): string | null {
  if (pw.length < MIN_PASSWORD_LENGTH) return `Le mot de passe doit contenir au moins ${MIN_PASSWORD_LENGTH} caractères.`;
  if (pw.length > 256) return "Mot de passe trop long.";
  if (!/[a-zA-Z]/.test(pw) || !/[0-9]/.test(pw)) return "Le mot de passe doit contenir des lettres et des chiffres.";
  return null;
}

export const hashPassword = (pw: string) => hash(pw, ARGON);
export const verifyPassword = (h: string, pw: string) => verify(h, pw).catch(() => false);

export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

// Empreinte factice pour égaliser le temps de réponse quand l'e-mail est inconnu.
let dummyHash: Promise<string> | null = null;

export type LoginResult =
  | { ok: true; token: string; expiresAt: Date; userId: string }
  | { ok: false; reason: "invalid" | "locked" | "disabled" };

export async function login(
  email: string,
  password: string,
  meta: { ip: string | null; userAgent: string | null },
  dbx: DB = defaultDb,
): Promise<LoginResult> {
  const normalized = email.trim().toLowerCase();
  const [user] = await dbx.select().from(schema.users).where(sql`lower(${schema.users.email}) = ${normalized}`).limit(1);
  if (!user) {
    dummyHash ??= hashPassword("altair-dummy-password-0");
    await verifyPassword(await dummyHash, password);
    return { ok: false, reason: "invalid" };
  }
  if (user.disabledAt) return { ok: false, reason: "disabled" };
  if (user.lockedUntil && user.lockedUntil > new Date()) return { ok: false, reason: "locked" };

  const valid = await verifyPassword(user.passwordHash, password);
  if (!valid) {
    const failed = user.failedLoginCount + 1;
    const lock = failed >= MAX_FAILED_LOGINS ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null;
    await dbx.update(schema.users).set({ failedLoginCount: lock ? 0 : failed, lockedUntil: lock }).where(eq(schema.users.id, user.id));
    await writeAudit(dbx, { organizationId: null, userId: user.id, action: lock ? "auth.locked" : "auth.failed", entityType: "user", entityId: user.id, ip: meta.ip });
    return { ok: false, reason: lock ? "locked" : "invalid" };
  }

  const [firstMembership] = await dbx.select().from(schema.memberships).where(eq(schema.memberships.userId, user.id)).orderBy(schema.memberships.createdAt).limit(1);
  const token = randomBytes(32).toString("base64url");
  const ttlHours = Number(process.env.SESSION_TTL_HOURS ?? 12);
  const expiresAt = new Date(Date.now() + ttlHours * 3_600_000);
  await dbx.insert(schema.sessions).values({
    id: hashToken(token), userId: user.id, organizationId: firstMembership?.organizationId ?? null, expiresAt,
    ip: meta.ip, userAgent: meta.userAgent?.slice(0, 300) ?? null,
  });
  await dbx.update(schema.users).set({ failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() }).where(eq(schema.users.id, user.id));
  await writeAudit(dbx, { organizationId: firstMembership?.organizationId ?? null, userId: user.id, action: "auth.login", entityType: "user", entityId: user.id, ip: meta.ip });
  return { ok: true, token, expiresAt, userId: user.id };
}

export async function getSession(token: string, dbx: DB = defaultDb) {
  const [row] = await dbx
    .select({ session: schema.sessions, user: schema.users })
    .from(schema.sessions)
    .innerJoin(schema.users, eq(schema.users.id, schema.sessions.userId))
    .where(and(eq(schema.sessions.id, hashToken(token)), gt(schema.sessions.expiresAt, new Date())))
    .limit(1);
  if (!row || row.user.disabledAt) return null;
  return row;
}

export async function logout(token: string, dbx: DB = defaultDb): Promise<void> {
  await dbx.delete(schema.sessions).where(eq(schema.sessions.id, hashToken(token)));
}

export async function createUser(
  input: { email: string; displayName: string; password: string },
  dbx: DB = defaultDb,
): Promise<string> {
  const policy = validatePasswordPolicy(input.password);
  if (policy) throw new Error(policy);
  const [u] = await dbx.insert(schema.users).values({
    email: input.email.trim().toLowerCase(), displayName: input.displayName.trim(), passwordHash: await hashPassword(input.password),
  }).returning({ id: schema.users.id });
  return u!.id;
}
