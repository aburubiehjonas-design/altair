import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createDefaultServices } from "@/lib/services/reservations/reservations";
import { connectPartner, runPartnerBookingSyncs } from "@/lib/services/reservations/partner-bookings";
import { RETRY_CAP_HOURS, recordSyncRun, retryPending } from "@/lib/services/core/sync-journal";
import { MAX_AUTO_FAILURES } from "@/lib/integrations/health";
import { makeTenant, resetTestDatabase } from "./helpers";

// Journal des synchronisations et reprise espacée communs aux connecteurs (ADR-183). Données fictives.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const NOW = new Date("2026-12-03T10:00:00Z");
const IC = schema.integrationConnections,
  RUNS = schema.integrationSyncRuns;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Journal");
  const co = await createCompany(A.ctx, { legalName: "Journal SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Relais" })).id;
  await createDefaultServices(A.ctx, est).catch(() => undefined);
});
afterAll(async () => {
  await pool.end();
});

const conn = async () =>
  (
    await db
      .select()
      .from(IC)
      .where(and(eq(IC.organizationId, A.org.id), eq(IC.establishmentId, est), eq(IC.provider, "google_reserve")))
  )[0] ??
  (
    await db
      .select()
      .from(IC)
      .where(and(eq(IC.organizationId, A.org.id), eq(IC.establishmentId, est)))
  )[0]!;

describe("journal des synchronisations et nouvel essai espacé", () => {
  it("chaque lecture d'une plateforme de réservation laisse une ligne d'historique", async () => {
    await connectPartner(A.ctx, est, "google", NOW);
    const before = (await db.select().from(RUNS).where(eq(RUNS.organizationId, A.org.id))).length;
    await runPartnerBookingSyncs(new Date(NOW.getTime() + 60_000));
    const runs = await db.select().from(RUNS).where(eq(RUNS.organizationId, A.org.id));
    expect(runs.length).toBe(before + 1);
    expect(runs.at(-1)).toMatchObject({ trigger: "auto", outcome: "success", establishmentId: est });
  });

  it("échecs : 15 min, 30 min, 1 h… plafonné, puis reprise suspendue ; un succès remet à zéro", async () => {
    let c = await conn();
    const delays: (number | null)[] = [];
    for (let i = 0; i < MAX_AUTO_FAILURES; i++) {
      const r = await recordSyncRun(db, c, {
        trigger: "auto",
        outcome: "error",
        startedAt: NOW,
        finishedAt: NOW,
        errors: { reservations: "Accès refusé" },
      });
      delays.push(r.nextSyncAt ? (r.nextSyncAt.getTime() - NOW.getTime()) / 60_000 : null);
      c = await conn();
      expect(c.consecutiveFailures).toBe(i + 1);
    }
    expect(delays).toEqual([15, 30, 60, 120, 240, null]);
    expect(Math.max(...delays.filter((d): d is number => d !== null))).toBeLessThanOrEqual(RETRY_CAP_HOURS * 60);
    expect(retryPending(c, new Date(NOW.getTime() + 365 * 86_400_000))).toBe(true); // suspendu
    // Le planificateur ne relit pas une connexion suspendue.
    const runsBefore = (await db.select().from(RUNS).where(eq(RUNS.organizationId, A.org.id))).length;
    await runPartnerBookingSyncs(new Date(NOW.getTime() + 86_400_000));
    expect((await db.select().from(RUNS).where(eq(RUNS.organizationId, A.org.id))).length).toBe(runsBefore);
    // Une nouvelle connexion (ou une lecture manuelle réussie) relance la reprise.
    await connectPartner(A.ctx, est, "google", NOW);
    c = await conn();
    expect(c.consecutiveFailures).toBe(0);
    expect(retryPending(c, NOW)).toBe(false);
  });

  it("attente pendant le délai de reprise, relecture une fois le délai passé", async () => {
    let c = await conn();
    await recordSyncRun(db, c, { trigger: "auto", outcome: "error", startedAt: NOW, finishedAt: NOW });
    c = await conn();
    expect(retryPending(c, new Date(NOW.getTime() + 10 * 60_000))).toBe(true);
    expect(retryPending(c, new Date(NOW.getTime() + 16 * 60_000))).toBe(false);
    await recordSyncRun(db, c, { trigger: "manual", outcome: "success", startedAt: NOW, counts: { created: 1 } });
    c = await conn();
    expect(c.consecutiveFailures).toBe(0);
    expect(c.nextSyncAt).toBeNull();
  });
});
