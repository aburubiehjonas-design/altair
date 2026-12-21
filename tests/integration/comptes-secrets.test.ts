import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { withTenant } from "@/lib/db/tenant";
import { USER_SECRET_COLUMNS, userColumns } from "@/lib/db/user-columns";
import { changePassword } from "@/lib/services/account/account";
import { login } from "@/lib/services/core/auth";
import { makeTenant, resetTestDatabase } from "./helpers";

/**
 * K-644 (audit sécurité du 21/12/2026, migration 0287) : sous le rôle de cloisonnement altair_tenant, les empreintes de mots de
 * passe et les secrets TOTP ne se lisent plus, même pour un compte de l'organisation liée. Données fictives.
 */
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
const META = { ip: "203.0.113.9", userAgent: "vitest" };

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Alpha");
  B = await makeTenant("Beta");
});
afterAll(async () => {
  await pool.end();
});

async function denied(p: PromiseLike<unknown>) {
  const e = await Promise.resolve(p).then(
    () => null,
    (x: unknown) => x as { cause?: { code?: string } },
  );
  expect(e?.cause?.code).toBe("42501");
}

describe("secrets des comptes cachés au rôle de cloisonnement", () => {
  it("altair_tenant lit toutes les colonnes de users sauf les secrets (une colonne ajoutée doit être accordée)", async () => {
    const { rows } = await pool.query<{ c: string; ok: boolean }>(`
      SELECT column_name AS c, has_column_privilege('altair_tenant', 'public.users', column_name, 'SELECT') AS ok
        FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'users'`);
    const secret = new Set<string>(USER_SECRET_COLUMNS);
    const wrong = rows.filter((r) => r.ok === secret.has(r.c)).map((r) => r.c);
    // Une colonne listée ici : ajouter « SELECT altair_grant_users_columns(); » à la fin de la migration qui l'a créée.
    expect(wrong).toEqual([]);
    expect(rows.length).toBe(Object.keys(userColumns).length + USER_SECRET_COLUMNS.length);
  });

  it("les fonctions SECURITY DEFINER ne sont pas appelables sous le rôle de cloisonnement (sauf déclencheur et garde RLS)", async () => {
    const { rows } = await pool.query<{ f: string }>(`
      SELECT p.proname AS f FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND p.prosecdef AND p.prorettype <> 'trigger'::regtype
         AND has_function_privilege('altair_tenant', p.oid, 'EXECUTE')`);
    // Gardes RLS de la migration 0291 : seules réponses oui/non sur un compte, jamais de données.
    expect(rows.map((r) => r.f).sort()).toEqual(["altair_tenant_member", "altair_tenant_user"]);
  });

  it("sous une organisation, les comptes et appartenances d'un autre restaurant sont invisibles (tour 1, K-703)", async () => {
    await withTenant(A.ctx.organizationId, async () => {
      const others = await db.select(userColumns).from(schema.users).where(eq(schema.users.id, B.ctx.userId));
      expect(others).toEqual([]);
      const all = await db.select({ id: schema.users.id }).from(schema.users);
      expect(all.map((r) => r.id)).toContain(A.ctx.userId);
      expect(all.map((r) => r.id)).not.toContain(B.ctx.userId);
      const m = await db
        .select({ org: schema.memberships.organizationId })
        .from(schema.memberships)
        .where(eq(schema.memberships.organizationId, B.ctx.organizationId));
      expect(m).toEqual([]);
      // Créer un compte puis son appartenance dans l'organisation liée marche (INSERT … RETURNING relit la ligne).
      const [nu] = await db
        .insert(schema.users)
        .values({ email: "nouveau.membre@alpha.test", displayName: "Nouveau", passwordHash: "test-seulement" } as never)
        .returning(userColumns);
      expect(nu?.email).toBe("nouveau.membre@alpha.test");
      await db
        .insert(schema.memberships)
        .values({ organizationId: A.ctx.organizationId, userId: nu!.id, role: "viewer" } as never);
      const [still] = await db.select(userColumns).from(schema.users).where(eq(schema.users.id, nu!.id));
      expect(still?.id).toBe(nu!.id);
      // Écrire une appartenance dans un autre restaurant est refusé.
      await expect(
        db.insert(schema.memberships).values({
          organizationId: B.ctx.organizationId,
          userId: A.ctx.userId,
          role: "viewer",
        } as never),
      ).rejects.toMatchObject({ cause: { code: "42501" } });
    });
  });

  it("une requête sous une organisation ne lit l'empreinte d'aucun compte, ni le sien ni celui d'un autre restaurant", async () => {
    await withTenant(A.ctx.organizationId, async () => {
      await denied(db.select().from(schema.users).where(eq(schema.users.id, B.ctx.userId)));
      await denied(
        db.select({ h: schema.users.passwordHash }).from(schema.users).where(eq(schema.users.id, A.ctx.userId)),
      );
      await denied(db.select({ t: schema.users.totpSecretEnc }).from(schema.users));
      const [me] = await db.select(userColumns).from(schema.users).where(eq(schema.users.id, A.ctx.userId));
      expect(me?.id).toBe(A.ctx.userId);
    });
  });

  it("connexion et changement de mot de passe marchent toujours sous une organisation liée", async () => {
    const [u] = await db
      .select({ email: schema.users.email })
      .from(schema.users)
      .where(eq(schema.users.id, A.ctx.userId));
    await withTenant(A.ctx.organizationId, async () => {
      await changePassword(
        A.ctx.userId,
        { current: "MotDePasseTest-123", next: "NouveauSecret-2026!", keepSessionId: "aucune" },
        META,
      );
    });
    const l = await withTenant(A.ctx.organizationId, () => login(u!.email, "NouveauSecret-2026!", META));
    expect(l.ok).toBe(true);
  });
});
