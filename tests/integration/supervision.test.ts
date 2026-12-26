import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import {
  coreChecks,
  dbSizeCheck,
  expectedMigrations,
  noteSchedulerTick,
  overall,
  pingHeartbeat,
  sizeCheckFromBytes,
  systemChecks,
} from "@/lib/services/platform/supervision";
import { emergencySwitches } from "@/lib/platform/emergency-switches";
import { mustAlert } from "@/lib/platform/incidents";
import { withTenant } from "@/lib/db/tenant";
import { PlatformAccessError } from "@/lib/services/platform/platform";
import { makeTenant, resetTestDatabase } from "./helpers";

// Supervision technique (ADR-185). Données fictives.
let A: Awaited<ReturnType<typeof makeTenant>>;
const PROD = { NODE_ENV: "production" } as Record<string, string | undefined>;
beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Plateforme");
  await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, A.userId));
});
afterAll(async () => {
  await pool.end();
});

describe("supervision", () => {
  it("base joignable et toutes les migrations du dépôt appliquées", async () => {
    const c = await coreChecks();
    expect(c.find((x) => x.code === "base")!.status).not.toBe("panne");
    expect(c.find((x) => x.code === "migrations")).toMatchObject({ status: "ok" });
    expect(expectedMigrations()).toBeGreaterThan(100);
    expect(expectedMigrations("/nulle/part")).toBeNull();
  });

  it("migration manquante en base : panne (la sonde de santé refuse alors la nouvelle version)", async () => {
    const { rows } = await pool.query<{ id: number }>(
      "SELECT id FROM drizzle.__drizzle_migrations ORDER BY id DESC LIMIT 1",
    );
    const saved = (await pool.query("SELECT * FROM drizzle.__drizzle_migrations WHERE id = $1", [rows[0]!.id])).rows[0];
    await pool.query("DELETE FROM drizzle.__drizzle_migrations WHERE id = $1", [rows[0]!.id]);
    try {
      const c = await coreChecks();
      expect(c.find((x) => x.code === "migrations")!.status).toBe("panne");
      expect(overall(c)).toBe("panne");
    } finally {
      await pool.query("INSERT INTO drizzle.__drizzle_migrations (id, hash, created_at) VALUES ($1, $2, $3)", [
        saved.id,
        saved.hash,
        saved.created_at,
      ]);
    }
  });

  it("planificateur en retard, e-mails bloqués, signal de vie absent : signalés", async () => {
    const now = new Date();
    noteSchedulerTick(new Date(now.getTime() - 50 * 60_000), 1200, null);
    await db.insert(schema.emailOutbox).values({
      organizationId: A.org.id,
      kind: "test",
      toEmail: "x@example.com",
      subject: "Test",
      text: "Test",
      createdAt: new Date(now.getTime() - 2 * 3_600_000),
    });
    const c = await systemChecks(A.userId, now, PROD);
    expect(c.find((x) => x.code === "planificateur")!.status).toBe("panne");
    // Le restaurant dont les e-mails attendent est nommé (C14-075).
    expect(c.find((x) => x.code === "emails")).toMatchObject({
      status: "attention",
      items: [{ organizationId: A.org.id, detail: expect.stringMatching(/^1 e-mail en attente depuis le /) }],
    });
    expect(c.find((x) => x.code === "exterieur")!.status).toBe("attention");
    noteSchedulerTick(new Date(now.getTime() - 5 * 60_000), 800, null);
    const ok = await systemChecks(A.userId, now, { ...PROD, ALTAIR_HEARTBEAT_URL: "https://hc-ping.com/abc" });
    expect(ok.find((x) => x.code === "planificateur")!.status).toBe("ok");
    expect(ok.find((x) => x.code === "exterieur")!.status).toBe("ok");
  });

  it("planificateur dans le conteneur worker (ARC-25) : dit où il tourne, sans fausse panne", async () => {
    const c = await systemChecks(A.userId, new Date(), { ...PROD, ALTAIR_SCHEDULER: "off", ALTAIR_WORKER: "on" });
    expect(c.find((x) => x.code === "planificateur")).toMatchObject({ status: "inconnu" });
    expect(c.find((x) => x.code === "planificateur")!.detail).toContain("worker");
  });

  it("interrupteur d'urgence resté actif : nommé en ligne, rien hors production (C14-155)", async () => {
    const line = async (env: Record<string, string>) =>
      (await systemChecks(A.userId, new Date(), { ...PROD, ...env })).find((x) => x.code === "interrupteurs");
    expect(await line({ ALTAIR_MAIL_TRANSPORT: "log" })).toBeUndefined();
    const on = await line({ ALTAIR_ENV: "production", ALTAIR_MAIL_TRANSPORT: "log" });
    expect(on!.status).toBe("attention");
    expect(on!.detail).toContain("aucun e-mail ne part");
    // Compte de la base de test : le constat suit le vrai droit du compte connecté.
    const me = await pool.query<{ s: boolean }>("SELECT rolsuper AS s FROM pg_roles WHERE rolname = session_user");
    expect(on!.detail.includes("compte propriétaire")).toBe(me.rows[0]!.s);
    expect(mustAlert(on!)).toBe(true);
  });

  it("sauvegardes : ligne présente en ligne seulement (C14-156)", async () => {
    const line = async (env: Record<string, string>) =>
      (await systemChecks(A.userId, new Date(), { ...PROD, ...env })).find((x) => x.code === "sauvegarde");
    expect(await line({ ALTAIR_FILE_DIR: "/dossier/absent" })).toBeUndefined();
    expect(await line({ ALTAIR_ENV: "production", ALTAIR_FILE_DIR: "/dossier/absent" })).toMatchObject({
      status: "inconnu",
    });
  });

  it("interrupteurs d'urgence : cloisonnement coupé = panne, worker = pas un oubli", () => {
    const at = (env: Record<string, string>, owner = false) =>
      emergencySwitches({ NODE_ENV: "production", ALTAIR_ENV: "production", ...env }, owner);
    expect(at({})).toEqual({ status: "ok", parts: [] });
    expect(at({ ALTAIR_RLS: "off" })!.status).toBe("panne");
    expect(at({ ALTAIR_SCHEDULER: "off" })!.parts).toEqual(["tâches automatiques arrêtées (ALTAIR_SCHEDULER)"]);
    expect(at({ ALTAIR_SCHEDULER: "off", ALTAIR_WORKER: "on" })!.status).toBe("ok");
    expect(
      at({ ALTAIR_PUSH_TRANSPORT: "log", ALTAIR_RAPPELCONSO: "off", ALTAIR_CONTEXT_SYNC: "off" }, true)!.parts,
    ).toHaveLength(4);
  });

  it("connexion retirée avec d'anciens échecs : plus d'alerte ; connexion active en échec : signalée (C14-111)", async () => {
    const [c] = await db
      .insert(schema.integrationConnections)
      .values({ organizationId: A.org.id, provider: "anthropic", status: "error", consecutiveFailures: 3 })
      .returning();
    const items = async () =>
      ((await systemChecks(A.userId, new Date(), PROD)).find((x) => x.code === "connecteurs")?.items ?? []).length;
    expect(await items()).toBe(1);
    for (const status of ["not_configured", "disabled"] as const) {
      await db.update(schema.integrationConnections).set({ status }).where(eq(schema.integrationConnections.id, c!.id));
      expect(await items()).toBe(0);
    }
    await db.delete(schema.integrationConnections).where(eq(schema.integrationConnections.id, c!.id));
  });

  it("taille de la base : lue en base, alerte au-delà du seuil de sortie des fichiers (TECH-004)", async () => {
    const real = await dbSizeCheck();
    expect(real).toMatchObject({ code: "taille_base", status: "ok" });
    expect(real.detail).toMatch(/Mo|Go/);
    expect(await dbSizeCheck(db, 0)).toMatchObject({ status: "attention" });
    expect(sizeCheckFromBytes(5 * 1024 ** 3).detail).toBe("5,0 Go (seuil d'alerte 20 Go).");
    expect(sizeCheckFromBytes(21 * 1024 ** 3)).toMatchObject({ status: "attention" });
    const c = await systemChecks(A.userId, new Date(), PROD);
    expect(c.find((x) => x.code === "taille_base")).toBeTruthy();
  });

  it("console réservée aux administrateurs de la plateforme, lisible même depuis une organisation liée", async () => {
    const B = await makeTenant("Client");
    await expect(systemChecks(B.userId)).rejects.toThrow(PlatformAccessError);
    // Sous isolation d'une organisation, la supervision voit quand même toute la plateforme (e-mails de A vus depuis B).
    const c = await withTenant(B.org.id, () => systemChecks(A.userId, new Date(), PROD));
    expect(c.find((x) => x.code === "emails")!.status).toBe("attention");
  });

  it("signal de vie : appelé seulement avec une adresse https, /fail en cas d'échec, jamais d'erreur levée", async () => {
    const calls: string[] = [];
    const fake = (async (u: string) => {
      calls.push(u);
      return new Response("OK");
    }) as unknown as typeof fetch;
    expect(await pingHeartbeat(false, {}, fake)).toBe(false);
    expect(await pingHeartbeat(false, { ALTAIR_HEARTBEAT_URL: "http://pas-https.example" }, fake)).toBe(false);
    expect(await pingHeartbeat(false, { ALTAIR_HEARTBEAT_URL: "https://hc-ping.com/abc" }, fake)).toBe(true);
    expect(await pingHeartbeat(true, { ALTAIR_HEARTBEAT_URL: "https://hc-ping.com/abc/" }, fake)).toBe(true);
    expect(calls).toEqual(["https://hc-ping.com/abc", "https://hc-ping.com/abc/fail"]);
    const broken = (async () => {
      throw new Error("réseau");
    }) as unknown as typeof fetch;
    expect(await pingHeartbeat(false, { ALTAIR_HEARTBEAT_URL: "https://hc-ping.com/abc" }, broken)).toBe(false);
  });
});
