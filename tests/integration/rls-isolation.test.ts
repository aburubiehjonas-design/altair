import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { bindTenant, currentTenant, withTenant, withoutTenant } from "@/lib/db/tenant";
import { createCompany, createEstablishment, listEstablishments } from "@/lib/services/account/structure";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { inviteMember } from "@/lib/services/account/members-invitations";
import { createEmployee } from "@/lib/services/team/team";
import { grantEmployeeAccess } from "@/lib/services/team/employee-acces";
import {
  createFileReadSession,
  createSession,
  getSession,
  keepAdminSessionUntil,
  logout,
} from "@/lib/services/core/auth";
import { setPublicPage } from "@/lib/services/marketing/visibility";
import { writeAudit } from "@/lib/services/core/audit";
import { makeTenant, resetTestDatabase } from "./helpers";

/**
 * Isolation des restaurants dans la base (RLS, K-003, ADR-180). Données fictives.
 * Les requêtes ci-dessous oublient VOLONTAIREMENT le filtre organization_id : c'est la base qui doit les arrêter.
 */
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let estA: string, estB: string;
/** Tables sans la politique tenant_isolation (migration 0121) ; memberships (0291), sessions et account_invites (0325) ont les leurs. */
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

  it("connexions ouvertes et liens d'invitation : ceux d'un autre restaurant sont invisibles et intouchables (migration 0325)", async () => {
    const S = schema.sessions,
      I = schema.accountInvites;
    const demain = new Date(Date.now() + 86_400_000);
    for (const [t, id] of [
      [A, "rls-a"],
      [B, "rls-b"],
    ] as const) {
      await db.insert(S).values({ id, userId: t.userId, organizationId: t.org.id, expiresAt: demain, ip: "192.0.2.1" });
      await db.insert(I).values({
        organizationId: t.org.id,
        userId: t.userId,
        tokenHash: id,
        expiresAt: demain,
        createdBy: t.userId,
      });
    }
    // Aucun filtre, volontairement.
    const vu = await withTenant(A.org.id, async () => ({
      sessions: (await db.select({ id: S.id }).from(S)).map((r) => r.id),
      liens: (await db.select({ id: I.tokenHash }).from(I)).map((r) => r.id),
    }));
    expect(vu).toEqual({ sessions: ["rls-a"], liens: ["rls-a"] });
    const retire = await withTenant(A.org.id, () => db.delete(S).where(eq(S.id, "rls-b")).returning());
    expect(retire).toEqual([]);
    // Ouvrir une session au nom d'une personne d'un autre restaurant : refusé par la base.
    await deniedByRls(
      withTenant(A.org.id, () =>
        db.insert(S).values({ id: "rls-pirate", userId: B.userId, organizationId: B.org.id, expiresAt: demain }),
      ),
    );
    // Membre retiré : sa session dans ce restaurant reste fermable, même s'il garde un accès ailleurs.
    await db.insert(S).values({ id: "rls-parti", userId: B.userId, organizationId: A.org.id, expiresAt: demain });
    const fermee = await withTenant(A.org.id, () => db.delete(S).where(eq(S.userId, B.userId)).returning({ id: S.id }));
    expect(fermee.map((r) => r.id)).toEqual(["rls-parti"]);
    // Sans organisation liée (connexion, planificateur) : tout reste visible.
    expect((await db.select({ id: S.id }).from(S)).map((r) => r.id).sort()).toEqual(["rls-a", "rls-b"]);
  });

  it("session lue par son seul jeton : elle s'ouvre, se prolonge et se ferme même liée à un autre restaurant (assistance)", async () => {
    // L'administrateur, chez le client B en assistance, garde sa propre session : A n'est pas un restaurant de B.
    const { token } = await withTenant(B.org.id, () => createSession(A.userId, { ip: "192.0.2.9", userAgent: null }));
    expect((await getSession(token))?.session.organizationId).toBe(A.org.id);
    const fin = new Date(Date.now() + 3_600_000);
    expect(await withTenant(B.org.id, () => keepAdminSessionUntil(token, fin))).toEqual(fin);
    await withTenant(B.org.id, () => logout(token));
    expect(await getSession(token)).toBeNull();
    const fichier = await withTenant(B.org.id, () =>
      createFileReadSession(A.userId, A.org.id, { ip: null, userAgent: null }),
    );
    expect(await getSession(fichier)).not.toBeNull();
  });

  it("page publique : deux restaurants du même nom ont chacun leur adresse, sans se voir (C13-219)", async () => {
    await db.update(schema.establishments).set({ name: "Le Jumeau", city: "Lyon" });
    const enLigne = (t: typeof A, establishmentId: string) =>
      withTenant(t.org.id, () => setPublicPage(t.ctx, { establishmentId, enabled: true }));
    expect((await enLigne(A, estA)).publicSlug).toBe("le-jumeau-lyon");
    expect((await enLigne(B, estB)).publicSlug).toBe("le-jumeau-lyon-2");
  });

  it("inviter une adresse déjà prise ailleurs : refus clair, comme sur le site où ce compte est invisible (C13-218)", async () => {
    const [b] = await db.select({ email: schema.users.email }).from(schema.users).where(eq(schema.users.id, B.userId));
    // Le restaurant A ne voit pas ce compte…
    expect(
      await withTenant(A.org.id, () =>
        db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.id, B.userId)),
      ),
    ).toEqual([]);
    // … mais la réponse le dit, au lieu d'une panne ou de « rechargez la page ».
    await expect(
      withTenant(A.org.id, () =>
        inviteMember(A.ctx, { name: "Bea", email: b!.email, role: "director", allEstablishments: true }),
      ),
    ).rejects.toThrow(/autre organisation/);
    const { id } = await createEmployee(A.ctx, {
      establishmentId: estA,
      team: "Salle",
      firstName: "Bea",
      birthName: "Exemple",
      email: b!.email,
    });
    await expect(withTenant(A.org.id, () => grantEmployeeAccess(A.ctx, id))).rejects.toThrow(/autre organisation/);
    // Une adresse libre marche toujours, et la fiche d'un autre restaurant reste introuvable.
    await db.update(schema.employees).set({ email: "bea-libre@test.local" }).where(eq(schema.employees.id, id));
    expect((await withTenant(A.org.id, () => grantEmployeeAccess(A.ctx, id))).token).toBeTruthy();
    await expect(withTenant(B.org.id, () => grantEmployeeAccess(B.ctx, id))).rejects.toThrow(/introuvable/);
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
