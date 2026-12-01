import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { DemoModeError, ensureDemoOrganization, enterDemoMode, leaveDemoMode } from "@/lib/demo/demo-mode";
import { accountsToConnect } from "@/lib/services/accounts-setup";
import { connectOverview } from "@/lib/services/connect";
import { activeMailConfig, enqueueMail } from "@/lib/services/mail";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

// Jours relatifs à aujourd'hui (les services refusent les pointages et pertes dans le futur).
const D2 = todayParis();
const D1 = new Date(Date.parse(`${D2}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

let admin: Awaited<ReturnType<typeof makeTenant>>;
let other: Awaited<ReturnType<typeof makeTenant>>;
const count = async (table: string, org: string) => Number(((await db.execute(sql.raw(`SELECT count(*)::int AS n FROM ${table} WHERE organization_id = '${org}'`))).rows[0] as { n: number }).n);

beforeAll(async () => {
  await resetTestDatabase();
  admin = await makeTenant("Test");
  other = await makeTenant("Restaurant");
  await db.update(schema.organizations).set({ isTest: true }).where(eq(schema.organizations.id, admin.org.id));
}, 60_000);
afterAll(async () => { await pool.end(); });

describe("mode démonstration du super-administrateur", () => {
  it("refusé à un utilisateur qui n'est pas super-administrateur", async () => {
    await expect(ensureDemoOrganization({ id: other.userId, platformAdmin: false }, D1)).rejects.toThrow(DemoModeError);
  });

  it("crée une organisation is_demo remplie (N-2 à aujourd'hui), tout affiché relié, rien d'envoyable", async () => {
    const { organizationId, created } = await ensureDemoOrganization({ id: admin.userId, platformAdmin: true }, D1);
    expect(created).toBe(true);
    const [org] = await db.select().from(schema.organizations).where(eq(schema.organizations.id, organizationId));
    expect(org!.isDemo).toBe(true);
    // Isolement : rien n'est écrit dans la vraie organisation.
    expect(await count("sales_entries", admin.org.id)).toBe(0);
    // Historique : de janvier N-2 au jour même, mois en cours compris.
    const [range] = (await db.execute(sql`SELECT min(business_date)::text AS a, max(business_date)::text AS b FROM sales_entries WHERE organization_id = ${organizationId}`)).rows as { a: string; b: string }[];
    expect(range!.a).toBe(`${Number(D1.slice(0, 4)) - 2}-01-01`);
    expect(range!.b).toBe(D1);
    for (const t of ["shifts", "purchase_invoices", "pennylane_records", "recipes", "reviews", "social_posts", "bank_transactions", "clock_events"]) expect(await count(t, organizationId), t).toBeGreaterThan(0);
    // Aucun accès réel enregistré : aucune connexion avec jeton.
    expect(await count("integration_connections", organizationId)).toBe(0);
    const ctx = { userId: admin.userId, organizationId, role: "owner" as const, establishmentIds: null };
    const accounts = await accountsToConnect(ctx);
    expect(accounts.items.every((i) => i.state === "connected")).toBe(true);
    const overview = await connectOverview(ctx);
    expect(overview.demo).toBe(true);
    expect(overview.items.every((i) => i.health === "healthy" && !i.actionable && !i.syncable)).toBe(true);
    // Envoi d'e-mails coupé hors transport « log » des tests, même si une boîte était enregistrée.
    const transport = process.env.ALTAIR_MAIL_TRANSPORT;
    delete process.env.ALTAIR_MAIL_TRANSPORT;
    try {
      expect(await activeMailConfig(organizationId)).toBeNull();
      expect(await enqueueMail(db, organizationId, { kind: "test", to: "x@exemple.invalid", subject: "s", text: "t" })).toBe(false);
    } finally { process.env.ALTAIR_MAIL_TRANSPORT = transport; }
  }, 120_000);

  it("le même jour : réutilisée ; un autre jour : l'ancienne est effacée et suspendue", async () => {
    const first = await ensureDemoOrganization({ id: admin.userId, platformAdmin: true }, D1);
    expect(first.created).toBe(false);
    const next = await ensureDemoOrganization({ id: admin.userId, platformAdmin: true }, D2);
    expect(next.created).toBe(true);
    const [old] = await db.select().from(schema.organizations).where(eq(schema.organizations.id, first.organizationId));
    expect(old!.suspendedAt).not.toBeNull();
    expect(await count("sales_entries", first.organizationId)).toBe(0);
    expect(await count("memberships", first.organizationId)).toBe(0);
  }, 180_000);

  it("entrer puis quitter : la session passe à la démo puis revient à la société de test", async () => {
    const [s] = await db.insert(schema.sessions).values({ id: `t-${Date.now()}`, userId: admin.userId, organizationId: admin.org.id, expiresAt: new Date(Date.now() + 3_600_000) }).returning();
    const { organizationId } = await enterDemoMode({ id: admin.userId, platformAdmin: true }, s!.id, admin.org.id);
    const [a] = await db.select({ o: schema.sessions.organizationId }).from(schema.sessions).where(eq(schema.sessions.id, s!.id));
    expect(a!.o).toBe(organizationId);
    expect(await leaveDemoMode(admin.userId, s!.id)).toBe(admin.org.id);
    const [b] = await db.select({ o: schema.sessions.organizationId }).from(schema.sessions).where(and(eq(schema.sessions.id, s!.id)));
    expect(b!.o).toBe(admin.org.id);
  }, 180_000);
});
