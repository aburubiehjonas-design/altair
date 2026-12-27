import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import {
  dbActivity,
  dbHealth,
  dbOverview,
  dbSources,
  dbTable,
  recordDbView,
  DbExplorerError,
} from "@/lib/services/platform/db-explorer";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Lot 4 Base de données (v0.491, ADR-304) : Admin ALTAIR › Base de données, lecture seule, données personnelles masquées. Données fictives. */
let admin: Awaited<ReturnType<typeof makeTenant>>;
let client: Awaited<ReturnType<typeof makeTenant>>;

beforeAll(async () => {
  await resetTestDatabase();
  admin = await makeTenant("Plateforme");
  client = await makeTenant("Bistrot");
  await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, admin.userId));
  const est = await createEstablishment(client.ctx, {
    companyId: (await createCompany(client.ctx, { legalName: "Bistrot SAS" })).id,
    name: "Bistrot Paris",
  });
  await pool.query(
    `INSERT INTO employees (organization_id, establishment_id, team, registry_number, first_name, birth_name, last_name, email, phone, birth_date, iban_enc)
    VALUES ($1, $2, 'Cuisine', 1, 'Camille', 'Fictive', 'Fictive', 'camille.fictive@test.local', '0611223344', '1990-01-01', 'chiffre')`,
    [client.org.id, est!.id],
  );
});
afterAll(async () => {
  await pool.end();
});

describe("Admin ALTAIR › Base de données", () => {
  it("refuse tout autre compte que le super-administrateur", async () => {
    await expect(dbOverview(client.userId)).rejects.toBeInstanceOf(DbExplorerError);
    await expect(dbTable(client.userId, "employees")).rejects.toBeInstanceOf(DbExplorerError);
    await expect(dbHealth(client.userId)).rejects.toBeInstanceOf(DbExplorerError);
  });

  it("l'aperçu montre les vingt lignes les plus récentes, dans l'ordre (C10-119)", async () => {
    await db.insert(schema.auditLog).values(
      Array.from({ length: 25 }, (_, i) => ({
        organizationId: client.org.id,
        action: `apercu.ligne${i}`,
        entityType: "organization",
        // Écrites dans le désordre : l'ordre vient de la date, pas de l'insertion.
        createdAt: new Date(Date.UTC(2090, 0, 1 + ((i * 7) % 25))),
      })),
    );
    const t = await dbTable(admin.userId, "audit_log");
    const j = t.columns.findIndex((c) => c.name === "action");
    const attendu = Array.from({ length: 25 }, (_, i) => ({ a: `apercu.ligne${i}`, d: (i * 7) % 25 }))
      .sort((a, b) => b.d - a.d)
      .slice(0, 20)
      .map((x) => x.a);
    expect(t.preview.map((r) => r[j])).toEqual(attendu);
  });

  it("« Non » se lit dans l'aperçu, le client et la suite du journal s'ouvrent, sauf pour un client supprimé (C14-249, C14-251)", async () => {
    const gone = await makeTenant("Parti");
    await db
      .update(schema.organizations)
      .set({ deletedAt: new Date() })
      .where(eq(schema.organizations.id, gone.org.id));
    for (const o of [client.org.id, gone.org.id])
      await db
        .insert(schema.auditLog)
        .values({ organizationId: o, action: "lienfiche.ouvrir", entityType: "organization" });
    const t = await dbTable(admin.userId, "organizations");
    const j = t.columns.findIndex((c) => c.name === "is_demo");
    expect(new Set(t.preview.map((r) => r[j]))).toEqual(new Set(["Non"]));
    expect(t.auditType).toBe("organization");
    const { events } = await dbActivity(admin.userId, { q: "lienfiche.ouvrir" });
    expect(events.find((e) => e.org === client.org.name)?.orgId).toBe(client.org.id);
    expect(events.find((e) => e.org === gone.org.name)?.orgId).toBeNull();
  });

  it("vue d'ensemble : chaque table rangée dans un domaine, liens entre domaines", async () => {
    const o = await dbOverview(admin.userId);
    expect(o.tables.length).toBeGreaterThan(250);
    expect(o.tables.filter((t) => !t.domain).map((t) => t.name)).toEqual([]);
    expect(o.domains.reduce((s, d) => s + d.tables, 0)).toBe(o.tables.length);
    expect(o.links.length).toBeGreaterThan(5);
    expect(o.personal).toBeGreaterThan(100);
    expect(o.tables.find((t) => t.name === "employees")!.rls).toBe(true);
  });

  it("compteurs de PostgreSQL perdus après un arrêt brutal : jamais « 0 ligne » pour une table remplie (C14-031)", async () => {
    await pool.query("ANALYZE employees");
    await pool.query("SELECT pg_stat_reset_single_table_counters('employees'::regclass)");
    const o = await dbOverview(admin.userId);
    expect(o.tables.find((t) => t.name === "employees")!.rows).toBe(1);
  });

  it("petite table jamais mesurée par PostgreSQL : vrai nombre de lignes, liste et fiche (C14-184)", async () => {
    await pool.query("CREATE TABLE essai_petite (id int)");
    try {
      await pool.query("INSERT INTO essai_petite SELECT generate_series(1, 7)");
      await pool.query("SELECT pg_stat_reset_single_table_counters('essai_petite'::regclass)");
      expect((await dbOverview(admin.userId)).tables.find((t) => t.name === "essai_petite")!.rows).toBe(7);
      expect((await dbTable(admin.userId, "essai_petite")).rows).toBe(7);
    } finally {
      await pool.query("DROP TABLE essai_petite");
    }
  });

  it("fiche d'une table : jamais de valeur personnelle ni secrète, ouverture journalisée une fois par heure", async () => {
    const t = await dbTable(admin.userId, "employees");
    const flat = JSON.stringify(t.preview);
    expect(flat).not.toContain("Camille");
    expect(flat).not.toContain("camille.fictive");
    expect(flat).not.toContain("611223344");
    const iban = t.columns.findIndex((c) => c.name === "iban_enc");
    expect(t.columns[iban]!.cls).toBe("secret");
    expect(t.columns.find((c) => c.name === "first_name")!.cls).toBe("personnel");
    expect(t.columns.find((c) => c.name === "organization_id")!.link).toBe("organizations");
    expect(t.inLinks.length).toBeGreaterThan(3);
    // Le client de la ligne par son nom, pas par un identifiant (C14-185).
    expect(t.preview[0]![t.columns.findIndex((c) => c.name === "organization_id")]).toBe(client.org.name);
    const views = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.action, "platform.db_view"), eq(schema.auditLog.entityId, "employees")));
    expect(views).toHaveLength(1);
    expect(views[0]!.organizationId).toBeNull();
    expect(await recordDbView(admin.userId, "employees")).toBe(false);
    expect(await recordDbView(admin.userId, "employees", db, new Date(Date.now() + 61 * 60_000))).toBe(true);
  });

  it("refuse un nom de table inventé ou dangereux", async () => {
    await expect(dbTable(admin.userId, "users; DROP TABLE users")).rejects.toThrow("Table inconnue");
    await expect(dbTable(admin.userId, "table_qui_n_existe_pas")).rejects.toThrow("Table inconnue");
  });

  it("santé : les règles de rangement sont toutes respectées sur une base neuve", async () => {
    const h = await dbHealth(admin.userId);
    const bad = h.rules.filter(
      (r) => ["index", "float", "argent", "fuseau", "date", "rls", "restaurants", "domaine"].includes(r.key) && r.count,
    );
    expect(bad.map((r) => `${r.key}: ${r.examples.join(", ")}`)).toEqual([]);
    expect(h.personal).toBeGreaterThan(100);
  });

  it("santé : les vues d'une extension ne comptent pas comme des tables d'ALTAIR (C14-152)", async () => {
    const before = await dbHealth(admin.userId);
    await pool.query(
      `CREATE VIEW vue_extension_essai AS SELECT 1.5::double precision AS total_time, 2::numeric AS total_cost,
        now()::timestamp AS vu_le, 'x'::text AS email`,
    );
    try {
      const h = await dbHealth(admin.userId);
      expect(h.rules.filter((r) => r.examples.some((x) => x.startsWith("vue_extension_essai")))).toEqual([]);
      expect(h.personal).toBe(before.personal);
    } finally {
      await pool.query("DROP VIEW vue_extension_essai");
    }
  });

  it("sources et qui a fait quoi : lecture de toutes les organisations, filtre par organisation", async () => {
    const s = await dbSources(admin.userId);
    expect(Array.isArray(s.connectors)).toBe(true);
    const all = await dbActivity(admin.userId);
    expect(all.events.length).toBeGreaterThan(0);
    const mine = await dbActivity(admin.userId, { org: client.org.id });
    expect(mine.events.every((e) => e.orgId === client.org.id)).toBe(true);
    expect(all.orgs.some((o) => o.id === client.org.id)).toBe(true);
  });

  it("qui a fait quoi : la recherche comprend les mots affichés, accents compris ou non (C14-141)", async () => {
    for (const q of ["Société", "societe", "company"]) {
      const { events } = await dbActivity(admin.userId, { org: client.org.id, q });
      expect(events.some((e) => e.entityType === "company")).toBe(true);
    }
    expect((await dbActivity(admin.userId, { q: "mot introuvable" })).events).toEqual([]);
  });

  it("qui a fait quoi : « jusqu'au » prend tout le jour à l'heure de Paris, date impossible ignorée (C14-187)", async () => {
    // 26/12 à 23 h 30 à Paris, puis 27/12 à 0 h 30.
    await pool.query(
      `INSERT INTO audit_log (organization_id, action, entity_type, created_at)
       VALUES ($1, 'essai.soir', 'essai', '2025-12-26T22:30:00Z'), ($1, 'essai.nuit', 'essai', '2025-12-26T23:30:00Z')`,
      [client.org.id],
    );
    const actions = async (until: string) =>
      (await dbActivity(admin.userId, { q: "essai.", until })).events.map((e) => e.action);
    expect(await actions("2025-12-26")).toEqual(["essai.soir"]);
    expect(await actions("2025-12-27")).toEqual(["essai.nuit", "essai.soir"]);
    for (const faux of ["2025-02-31", "hier", ""]) expect(await actions(faux)).toHaveLength(2);
    expect(await actions("0000-01-01")).toBeInstanceOf(Array);
    expect(await actions("9999-12-31")).toHaveLength(2);
    // « Du » et « Jusqu'au » le même jour : ce jour seulement, à l'heure de Paris (C14-229).
    const jour = async (since: string, until?: string) =>
      (await dbActivity(admin.userId, { q: "essai.", since, until })).events.map((e) => e.action);
    expect(await jour("2025-12-27", "2025-12-27")).toEqual(["essai.nuit"]);
    expect(await jour("2025-12-26", "2025-12-26")).toEqual(["essai.soir"]);
    expect(await jour("2025-12-28")).toEqual([]);
    expect(await jour("2025-12-27", "2025-12-26")).toEqual([]);
    expect(await jour("2025-02-31")).toHaveLength(2);
  });

  it("sources : connecteur débranché exprès, client suspendu ou supprimé jamais comptés en erreur (C14-056)", async () => {
    const IC = schema.integrationConnections;
    const read = async () => (await dbSources(admin.userId)).connectors.find((c) => c.provider === "pennylane");
    const org = (v: Partial<typeof schema.organizations.$inferInsert>) =>
      db.update(schema.organizations).set(v).where(eq(schema.organizations.id, client.org.id));
    await db
      .insert(IC)
      .values({ organizationId: client.org.id, provider: "pennylane", status: "error", lastError: "Refusé" });
    expect(await read()).toMatchObject({ orgs: 1, connected: 0, errors: 1 });
    // La connexion en erreur est nommée, sa raison sans donnée personnelle (C14-190).
    await db
      .update(IC)
      .set({ lastError: "Refusé pour camille@test.local" })
      .where(eq(IC.organizationId, client.org.id));
    const failing = async () => (await dbSources(admin.userId)).failing;
    expect(await failing()).toMatchObject([
      { orgId: client.org.id, org: client.org.name, provider: "pennylane", error: "Refusé pour <e-mail>" },
    ]);
    await org({ suspendedAt: new Date() });
    expect(await read()).toBeUndefined();
    expect(await failing()).toEqual([]);
    await org({ suspendedAt: null, deletedAt: new Date() });
    expect(await read()).toBeUndefined();
    await org({ deletedAt: null });
    await db.update(IC).set({ status: "disabled" }).where(eq(IC.organizationId, client.org.id));
    expect(await read()).toBeUndefined();
  });

  it("sources : dernier résultat et tablettes des clients ouverts seulement (C14-087)", async () => {
    const IC = schema.integrationConnections;
    const other = await makeTenant("Brasserie");
    await db.insert(IC).values({ organizationId: other.org.id, provider: "cashpad", status: "connected" });
    const run = (organizationId: string, outcome: string, at: string) =>
      db.insert(schema.integrationSyncRuns).values({
        organizationId,
        provider: "cashpad",
        trigger: "auto",
        outcome,
        startedAt: new Date(at),
        finishedAt: new Date(at),
      });
    await run(other.org.id, "success", "2026-12-20T10:00:00Z");
    await run(client.org.id, "error", "2026-12-21T10:00:00Z");
    const last = async () => (await dbSources(admin.userId)).connectors.find((c) => c.provider === "cashpad")?.last;
    expect(await last()).toMatchObject({ outcome: "error" });
    const suspend = (suspendedAt: Date | null) =>
      db.update(schema.organizations).set({ suspendedAt }).where(eq(schema.organizations.id, client.org.id));
    await suspend(new Date());
    expect(await last()).toMatchObject({ outcome: "success" });
    await suspend(null);
  });

  it("la lecture se fait en transaction en lecture seule (aucune écriture possible)", async () => {
    // Même mécanisme que le service : la base refuse l'écriture.
    await expect(
      db.transaction(async (tx) => {
        await tx.execute(sql`SET TRANSACTION READ ONLY`);
        await tx.insert(schema.platformSettings).values({} as never);
      }),
    ).rejects.toThrow();
  });
});
