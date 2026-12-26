import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { bindTenant, currentTenant, withTenant, withoutTenant } from "@/lib/db/tenant";
import { createCompany, createEstablishment, listEstablishments } from "@/lib/services/account/structure";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { writeAudit } from "@/lib/services/core/audit";
import { makeTenant, resetTestDatabase } from "./helpers";

/**
 * Isolation des restaurants dans la base (RLS, K-003, ADR-180). Données fictives.
 * Les requêtes ci-dessous oublient VOLONTAIREMENT le filtre organization_id : c'est la base qui doit les arrêter.
 */
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let estA: string, estB: string;
/** Tables sans la politique tenant_isolation (migration 0121) ; memberships a ses propres politiques depuis la 0291. */
const SHARED = ["memberships", "sessions", "account_invites"];

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Alpha");
  B = await makeTenant("Beta");
  estA = (
    await createEstablishment(A.ctx, {
      companyId: (await createCompany(A.ctx, { legalName: "Alpha SAS" })).id,
      name: "Alpha",
    })
  ).id;
  estB = (
    await createEstablishment(B.ctx, {
      companyId: (await createCompany(B.ctx, { legalName: "Beta SAS" })).id,
      name: "Beta",
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

/** Refus de la base (code 42501 « new row violates row-level security policy »), enveloppé par Drizzle. */
async function deniedByRls(p: Promise<unknown>) {
  const e = await p.then(
    () => null,
    (x: unknown) => x as { cause?: { code?: string; message?: string } },
  );
  expect(e?.cause?.code).toBe("42501");
  expect(e?.cause?.message).toMatch(/row-level security/);
}
const allEstablishments = () =>
  db.select({ id: schema.establishments.id, org: schema.establishments.organizationId }).from(schema.establishments);

describe("isolation des restaurants dans la base (RLS)", () => {
  it("chaque table qui porte organization_id est protégée, sauf les tables communes listées", async () => {
    const { rows } = await pool.query<{ t: string; rls: boolean; policy: boolean }>(`
      SELECT c.relname AS t, c.relrowsecurity AS rls,
        EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = c.relname AND p.policyname = 'tenant_isolation') AS policy
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'organization_id' AND NOT a.attisdropped
      WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')`);
    expect(rows.length).toBeGreaterThan(100);
    const unprotected = rows.filter((r) => !SHARED.includes(r.t) && !(r.rls && r.policy)).map((r) => r.t);
    // Une nouvelle table avec organization_id ? Terminer sa migration par « SELECT altair_enable_tenant_rls(); ».
    expect(unprotected).toEqual([]);
    expect(rows.filter((r) => SHARED.includes(r.t)).every((r) => !r.policy)).toBe(true);
  });

  it("journal d'audit : chaque organisation ne lit que le sien, écrit le sien ou sans organisation (audit cyber CY-04)", async () => {
    await writeAudit(db, { organizationId: A.org.id, userId: A.ctx.userId, action: "test.rls_a", entityType: "test" });
    await writeAudit(db, { organizationId: B.org.id, userId: B.ctx.userId, action: "test.rls_b", entityType: "test" });
    const seen = await withTenant(A.org.id, () =>
      db.select({ org: schema.auditLog.organizationId }).from(schema.auditLog),
    );
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((r) => r.org === A.org.id)).toBe(true);
    // Événement de compte sans organisation (mot de passe, double authentification) : toujours écrit sous isolation.
    await withTenant(A.org.id, () =>
      writeAudit(db, { organizationId: null, userId: A.ctx.userId, action: "test.rls_compte", entityType: "user" }),
    );
    await deniedByRls(
      withTenant(A.org.id, () =>
        writeAudit(db, {
          organizationId: B.org.id,
          userId: A.ctx.userId,
          action: "test.rls_intrus",
          entityType: "test",
        }),
      ),
    );
    const all = await db.select({ action: schema.auditLog.action }).from(schema.auditLog);
    expect(all.map((r) => r.action)).toEqual(expect.arrayContaining(["test.rls_b", "test.rls_compte"]));
    expect(all.map((r) => r.action)).not.toContain("test.rls_intrus");
  });

  it("sans organisation liée (planificateur, scripts), tout reste visible comme avant", async () => {
    expect(currentTenant()).toBeNull();
    const ids = (await allEstablishments()).map((r) => r.id);
    expect(ids).toEqual(expect.arrayContaining([estA, estB]));
  });

  it("organisation liée : une lecture sans filtre ne voit que ses propres lignes", async () => {
    const rows = await withTenant(A.org.id, () => allEstablishments());
    expect(rows.map((r) => r.id)).toEqual([estA]);
    const rowsB = await withTenant(B.org.id, () => allEstablishments());
    expect(rowsB.map((r) => r.id)).toEqual([estB]);
    // Jointures et sous-requêtes aussi.
    const n = await withTenant(A.org.id, () =>
      db
        .select({ n: sql<number>`(select count(*)::int from companies)` })
        .from(schema.organizations)
        .limit(1),
    );
    expect(n[0]!.n).toBe(1);
  });

  it("organisation liée : impossible de modifier, d'effacer ou de créer chez une autre", async () => {
    const upd = await withTenant(A.org.id, () =>
      db.update(schema.establishments).set({ name: "Piraté" }).where(eq(schema.establishments.id, estB)).returning(),
    );
    expect(upd).toEqual([]);
    const del = await withTenant(A.org.id, () =>
      db.delete(schema.establishments).where(eq(schema.establishments.id, estB)).returning(),
    );
    expect(del).toEqual([]);
    const [b] = await db.select().from(schema.establishments).where(eq(schema.establishments.id, estB));
    expect(b!.name).toBe("Beta");
    // Écrire une ligne au nom de B depuis A : refusé par la base (row-level security).
    const companyB = (
      await db.select().from(schema.companies).where(eq(schema.companies.organizationId, B.org.id))
    )[0]!;
    await deniedByRls(
      withTenant(A.org.id, () =>
        db.insert(schema.establishments).values({ organizationId: B.org.id, companyId: companyB.id, name: "Intrus" }),
      ),
    );
    // Déplacer sa propre ligne vers B : refusé aussi.
    await deniedByRls(
      withTenant(A.org.id, () =>
        db.update(schema.establishments).set({ organizationId: B.org.id }).where(eq(schema.establishments.id, estA)),
      ),
    );
  });

  it("les services fonctionnent normalement sous isolation (lecture, écriture, transaction)", async () => {
    const list = await withTenant(A.org.id, () => listEstablishments(A.ctx));
    expect(list.map((r) => r.e.id)).toEqual([estA]);
    const s = await withTenant(A.org.id, () => createSupplier(A.ctx, { name: "Primeur RLS" }));
    expect(s.organizationId).toBe(A.org.id);
    const tx = await withTenant(A.org.id, () =>
      db.transaction(async (t) => (await t.select().from(schema.suppliers)).map((r) => r.organizationId)),
    );
    expect(new Set(tx)).toEqual(new Set([A.org.id]));
  });

  it("une connexion rendue au pool ne garde jamais l'organisation précédente", async () => {
    for (let i = 0; i < 12; i++) await withTenant(i % 2 ? A.org.id : B.org.id, () => allEstablishments());
    // Toutes les connexions du pool sont passées sous isolation : les requêtes suivantes, sans organisation, voient tout.
    const results = await Promise.all(Array.from({ length: 12 }, () => allEstablishments()));
    for (const r of results) expect(r.map((x) => x.id)).toEqual(expect.arrayContaining([estA, estB]));
    const { rows } = await pool.query<{ r: string }>("SELECT current_user AS r");
    expect(rows[0]!.r).not.toBe("altair_tenant");
  });

  it("en parallèle, deux organisations ne se mélangent pas", async () => {
    const runs = await Promise.all(
      Array.from({ length: 20 }, (_, i) => {
        const org = i % 2 ? A.org.id : B.org.id;
        return withTenant(org, async () => ({ org, seen: (await allEstablishments()).map((r) => r.org) }));
      }),
    );
    for (const r of runs) expect(new Set(r.seen)).toEqual(new Set([r.org]));
  });

  it("bindTenant (session) suit la suite de l'exécution ; withoutTenant lève l'isolation pour la plateforme", async () => {
    const seen = await new Promise<string[]>((resolve, reject) =>
      setImmediate(async () => {
        try {
          bindTenant(B.org.id);
          await new Promise((r) => setTimeout(r, 1));
          const own = (await allEstablishments()).map((r) => r.id);
          const all = await withoutTenant(async () => (await allEstablishments()).map((r) => r.id));
          resolve([...own, "|", ...all]);
        } catch (e) {
          reject(e);
        }
      }),
    );
    const [own, all] = [seen.slice(0, seen.indexOf("|")), seen.slice(seen.indexOf("|") + 1)];
    expect(own).toEqual([estB]);
    expect(all).toEqual(expect.arrayContaining([estA, estB]));
    // Le contexte du test lui-même n'a pas été touché.
    expect(currentTenant()).toBeNull();
  });

  it("appartenances : celles d'un autre restaurant sont invisibles, celles de ses propres membres restent lisibles (migration 0291)", async () => {
    const m = await withTenant(A.org.id, () =>
      db.select().from(schema.memberships).where(eq(schema.memberships.organizationId, B.org.id)),
    );
    expect(m.length).toBe(0);
    const mine = await withTenant(A.org.id, () =>
      db.select().from(schema.memberships).where(eq(schema.memberships.userId, A.ctx.userId)),
    );
    expect(mine.length).toBe(1);
  });

  it("interrupteur d'urgence ALTAIR_RLS=off : aucune isolation", async () => {
    process.env.ALTAIR_RLS = "off";
    try {
      const rows = await withTenant(A.org.id, () => allEstablishments());
      expect(rows.map((r) => r.id)).toEqual(expect.arrayContaining([estA, estB]));
    } finally {
      delete process.env.ALTAIR_RLS;
    }
  });

  it("identifiant d'organisation invalide refusé", async () => {
    expect(() => withTenant("x'; DROP TABLE users; --", async () => 1)).toThrow();
  });
});
