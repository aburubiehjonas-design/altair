import { createHash, timingSafeEqual } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { hashPassword, validatePasswordPolicy } from "@/lib/services/core/auth";
import { writeAudit } from "@/lib/services/core/audit";

/**
 * Installation initiale : création du premier compte propriétaire et de son organisation.
 * Possible uniquement si (1) ALTAIR_SETUP_TOKEN est défini sur le serveur (≥ 32 caractères),
 * (2) le jeton fourni correspond (comparaison à temps constant), (3) aucun compte n'existe encore.
 * Le contrôle (3) est refait dans une transaction verrouillée : deux demandes simultanées ne créent qu'un compte.
 */
export const MIN_SETUP_TOKEN_LENGTH = 32;

export function setupTokenConfigured(env: Record<string, string | undefined> = process.env): boolean {
  return (env.ALTAIR_SETUP_TOKEN ?? "").length >= MIN_SETUP_TOKEN_LENGTH;
}

export function checkSetupToken(candidate: string, env: Record<string, string | undefined> = process.env): boolean {
  const expected = env.ALTAIR_SETUP_TOKEN ?? "";
  if (expected.length < MIN_SETUP_TOKEN_LENGTH || !candidate) return false;
  const a = createHash("sha256").update(candidate).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

export async function hasAnyUser(dbx: DB = defaultDb): Promise<boolean> {
  const rows = await dbx
    .select({ one: sql<number>`1` })
    .from(schema.users)
    .limit(1);
  return rows.length > 0;
}

export function slugify(name: string): string {
  return (
    name
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "organisation"
  );
}

export type FirstOwnerInput = { orgName: string; email: string; displayName: string; password: string };
export type FirstOwnerResult =
  | { ok: true; userId: string; organizationId: string }
  | { ok: false; reason: "already_installed" | "policy"; message: string };

export async function createFirstOwner(
  input: FirstOwnerInput,
  dbx: DB = defaultDb,
  opts: { ip?: string | null; allowExisting?: boolean } = {},
): Promise<FirstOwnerResult> {
  const policy = validatePasswordPolicy(input.password);
  if (policy) return { ok: false, reason: "policy", message: policy };
  const passwordHash = await hashPassword(input.password);
  return dbx.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(424242)`);
    if (!opts.allowExisting) {
      const existing = await tx
        .select({ one: sql<number>`1` })
        .from(schema.users)
        .limit(1);
      if (existing.length > 0)
        return {
          ok: false as const,
          reason: "already_installed" as const,
          message: "ALTAIR est déjà installé : connectez-vous.",
        };
    }
    const [u] = await tx
      .insert(schema.users)
      .values({
        email: input.email.trim().toLowerCase(),
        displayName: input.displayName.trim(),
        passwordHash,
      })
      .returning({ id: schema.users.id });
    const [org] = await tx
      .insert(schema.organizations)
      .values({ name: input.orgName.trim(), slug: slugify(input.orgName), isDemo: false, requireMfa: true })
      .returning({ id: schema.organizations.id });
    await tx.insert(schema.memberships).values({ userId: u!.id, organizationId: org!.id, role: "owner" });
    await tx.update(schema.users).set({ createdByOrganizationId: org!.id }).where(eq(schema.users.id, u!.id));
    await writeAudit(tx, {
      organizationId: org!.id,
      userId: u!.id,
      action: "organization.create",
      entityType: "organization",
      entityId: org!.id,
      after: { name: input.orgName.trim(), via: opts.allowExisting ? "script" : "installation" },
      ip: opts.ip ?? null,
    });
    return { ok: true as const, userId: u!.id, organizationId: org!.id };
  });
}
