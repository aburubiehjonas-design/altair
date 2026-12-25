import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { savePennylaneToken, testPennylane } from "@/lib/services/finance/pennylane-connexion";
import {
  ConnectError,
  connectOverview,
  connectorDetail,
  disconnectConnector,
  runAutoSyncs,
  setAutoSync,
  syncNow,
} from "@/lib/services/account/connect";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import type { Fetcher } from "@/lib/pennylane/client";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est1: string, est2: string;
const TOKEN = "pl_test_connect_0123456789abcd";
const res = (status: number, body: unknown): Awaited<ReturnType<Fetcher>> => ({
  status,
  headers: { get: () => null },
  text: async () => JSON.stringify(body),
});
let down = false;
const fake: Fetcher = async (url, init) => {
  if (down) return res(503, {});
  if (init.headers.Authorization !== `Bearer ${TOKEN}`) return res(401, {});
  const path = new URL(url).pathname.replace(/^.*\/v2/, "");
  if (path === "/me") return res(200, { company: { id: 7, name: "Centre SAS" } });
  if (path === "/supplier_invoices")
    return res(200, {
      has_more: false,
      next_cursor: null,
      items: [{ id: 1, invoice_number: "F-1", date: "2026-11-20", amount: "100.00", payment_status: "to_be_paid" }],
    });
  if (path === "/customer_invoices") return res(200, { has_more: false, next_cursor: null, items: [] });
  return res(403, {});
};
const conn = async (e: string) =>
  (
    await db
      .select()
      .from(schema.integrationConnections)
      .where(
        and(
          eq(schema.integrationConnections.provider, "pennylane"),
          eq(schema.integrationConnections.establishmentId, e),
        ),
      )
  )[0]!;
const runs = async (e: string) =>
  db.select().from(schema.integrationSyncRuns).where(eq(schema.integrationSyncRuns.establishmentId, e));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Centre");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Centre SAS" });
  est1 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Rive gauche" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Rive droite" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("centre des connexions", () => {
  it("catalogue : rien n'est connecté par défaut, aucun service « en bonne santé » sans appel réel", async () => {
    const o = await connectOverview(A.ctx);
    expect(o.summary).toMatchObject({ connected: 0, healthy: 0, attention: 0, autoSync: 0 });
    expect(o.items.every((i) => i.health === "not_configured")).toBe(true);
    // Cashpad (v0.635.2) : codé, accès à demander à Cashpad, jamais « en bonne santé » sans appel réel.
    expect(o.items.find((i) => i.def.provider === "cashpad")).toMatchObject({
      availability: "access_required",
      actionable: true,
      syncable: true,
      health: "not_configured",
    });
    expect(o.items.find((i) => i.def.provider === "thefork")).toMatchObject({ actionable: false, syncable: false });
    const d = await connectorDetail(A.ctx, "pennylane");
    expect(d!.connections.map((c) => [c.establishmentName, c.health])).toEqual([
      ["Rive droite", "not_configured"],
      ["Rive gauche", "not_configured"],
    ]);
    expect(d!.mapping.length).toBeGreaterThan(3);
    expect(await connectorDetail(A.ctx, "inconnu")).toBeNull();
  });

  it("synchronisation manuelle : historique écrit, santé et données récupérées à jour", async () => {
    await savePennylaneToken(A.ctx, est1, TOKEN, db, fake);
    await syncNow(A.ctx, "pennylane", est1, db, fake);
    const h = await runs(est1);
    expect(h).toHaveLength(2);
    expect(h.every((r) => r.trigger === "manual" && r.outcome === "partial" && r.userId === A.ctx.userId)).toBe(true);
    expect(h[0]!.counts).toMatchObject({ supplier_invoice: 1, customer_invoice: 0, transaction: 0 });
    expect(Object.keys(h[0]!.errors as object)).toEqual(["transaction", "bank_account"]);
    const d = await connectorDetail(A.ctx, "pennylane");
    const c1 = d!.connections.find((c) => c.establishmentId === est1)!;
    // v0.572.1 : relecture automatique activée d'office avec le jeton (prochaine lecture programmée).
    expect(c1).toMatchObject({ health: "healthy", autoSync: true });
    expect(c1.nextSyncAt).toBeTruthy();
    expect(d!.held).toEqual([{ label: "Factures fournisseurs", count: 1, establishmentName: "Rive gauche" }]);
    expect(d!.missing.some((m) => m.startsWith("Rive gauche : Transactions bancaires non lues"))).toBe(true);
    expect(d!.missing.some((m) => m.startsWith("Rive droite"))).toBe(true);
    expect(d!.history).toHaveLength(2);
    await expect(syncNow(A.ctx, "cashpad", est1, db, fake)).rejects.toThrow(ConnectError);
  });

  it("droits et cloisonnement : seul le propriétaire règle ; un autre client ne voit rien", async () => {
    await expect(
      setAutoSync({ ...A.ctx, role: "director" }, "pennylane", est1, { enabled: true, intervalHours: 24 }),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(setAutoSync(B.ctx, "pennylane", est1, { enabled: true, intervalHours: 24 })).rejects.toThrow(
      PermissionDeniedError,
    );
    await expect(disconnectConnector(B.ctx, "pennylane", est1)).rejects.toThrow(PermissionDeniedError);
    await expect(connectorDetail({ ...A.ctx, role: "staff" }, "pennylane")).rejects.toThrow(PermissionDeniedError);
    const other = await connectorDetail(B.ctx, "pennylane");
    expect(other!.history).toHaveLength(0);
    expect(other!.held).toHaveLength(0);
    expect((await connectOverview(B.ctx)).summary.connected).toBe(0);
    // Un directeur limité à « Rive droite » ne voit ni l'historique ni les pièces de « Rive gauche ».
    const limited = await connectorDetail({ ...A.ctx, role: "director", establishmentIds: [est2] }, "pennylane");
    expect(limited!.history).toHaveLength(0);
    expect(limited!.held).toHaveLength(0);
  });

  it("réglages : interdit sans connexion, intervalle borné, audit écrit", async () => {
    await expect(setAutoSync(A.ctx, "pennylane", est2, { enabled: true, intervalHours: 24 })).rejects.toThrow(
      /Connectez d'abord/,
    );
    await expect(setAutoSync(A.ctx, "pennylane", est1, { enabled: true, intervalHours: 0 })).rejects.toThrow(
      /Intervalle/,
    );
    await expect(setAutoSync(A.ctx, "gmail", est1, { enabled: true, intervalHours: 24 })).rejects.toThrow(ConnectError);
    const now = new Date();
    await setAutoSync(A.ctx, "pennylane", est1, { enabled: true, intervalHours: 6 }, now);
    const c = await conn(est1);
    expect(c.autoSync).toBe(true);
    expect(c.syncIntervalHours).toBe(6);
    // Dernière lecture il y a quelques secondes : prochaine lecture dans 6 h, pas tout de suite.
    expect(c.nextSyncAt!.getTime()).toBeGreaterThan(now.getTime() + 5.9 * 3_600_000);
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(eq(schema.auditLog.organizationId, A.ctx.organizationId), eq(schema.auditLog.action, "connect.auto_sync")),
      );
    expect(audit).toHaveLength(1);
  });

  it("planificateur : lit ce qui est dû, reprise progressive après erreur, une fois par jour après 6 échecs, reprise seule", async () => {
    const c0 = await conn(est1);
    const t0 = new Date(c0.nextSyncAt!.getTime() + 1000);
    expect(await runAutoSyncs(new Date(c0.nextSyncAt!.getTime() - 60_000), db, fake)).toEqual({ ok: 0, failed: 0 });
    expect(await runAutoSyncs(t0, db, fake)).toEqual({ ok: 1, failed: 0 });
    let c = await conn(est1);
    expect(c.nextSyncAt!.getTime()).toBe(t0.getTime() + 6 * 3_600_000);
    const autoRun = (await runs(est1)).find((r) => r.trigger === "auto")!;
    expect(autoRun).toMatchObject({ userId: null, outcome: "partial" });

    down = true;
    let t = new Date(c.nextSyncAt!.getTime() + 1000);
    expect(await runAutoSyncs(t, db, fake)).toEqual({ ok: 0, failed: 1 });
    c = await conn(est1);
    expect(c).toMatchObject({ status: "error", consecutiveFailures: 1 });
    expect(c.nextSyncAt!.getTime() - t.getTime()).toBe(15 * 60_000);
    expect(
      (await connectorDetail(A.ctx, "pennylane"))!.connections.find((x) => x.establishmentId === est1)!.health,
    ).toBe("failing");
    for (let i = 2; i <= 6; i++) {
      t = new Date(c.nextSyncAt!.getTime() + 1000);
      await runAutoSyncs(t, db, fake);
      c = await conn(est1);
      expect(c.consecutiveFailures).toBe(i);
    }
    expect(c.nextSyncAt!.getTime() - t.getTime()).toBe(86_400_000);
    expect(
      (await connectorDetail(A.ctx, "pennylane"))!.connections.find((x) => x.establishmentId === est1)!.health,
    ).toBe("suspended");
    expect(await runAutoSyncs(new Date(t.getTime() + 80_000_000), db, fake)).toEqual({ ok: 0, failed: 0 });
    // Les données déjà lues restent (aucune perte sur erreur) ; une lecture manuelle réussie relance la reprise.
    expect((await connectorDetail(A.ctx, "pennylane"))!.held[0]!.count).toBe(1);
    down = false;
    await syncNow(A.ctx, "pennylane", est1, db, fake);
    c = await conn(est1);
    expect(c).toMatchObject({ status: "connected", consecutiveFailures: 0 });
    expect(c.nextSyncAt).not.toBeNull();
    // C07-051 : arrêtée par l'ancienne règle (6 échecs, aucune date), elle reprend sans que personne la relance.
    await db
      .update(schema.integrationConnections)
      .set({ status: "error", consecutiveFailures: 6, nextSyncAt: null })
      .where(eq(schema.integrationConnections.id, c.id));
    expect(await runAutoSyncs(t, db, fake)).toEqual({ ok: 1, failed: 0 });
    expect(await conn(est1)).toMatchObject({ status: "connected", consecutiveFailures: 0 });
    // C07-052 : « Tester » pendant une panne passagère ne coupe pas une connexion qui marche ; un jeton refusé, si.
    const panne =
      (status: number): Fetcher =>
      async () =>
        res(status, {});
    expect((await testPennylane(A.ctx, est1, db, panne(503))).ok).toBe(false);
    expect((await testPennylane(A.ctx, est1, db, async () => Promise.reject(new Error("réseau")))).ok).toBe(false);
    expect(await conn(est1)).toMatchObject({ status: "connected", lastError: null });
    expect((await testPennylane(A.ctx, est1, db, panne(401))).ok).toBe(false);
    expect((await conn(est1)).status).toBe("error");
    expect((await testPennylane(A.ctx, est1, db, fake)).ok).toBe(true);
  });

  it("déconnexion : jeton, données lues, historique et réglage automatique effacés ; l'autre établissement intact", async () => {
    // Audit Finance FI-09 (v0.599) : une société Pennylane par établissement ; le second relie une autre société.
    const other: Fetcher = async (url, init) =>
      new URL(url).pathname.endsWith("/me") ? res(200, { company: { id: 8, name: "Autre SAS" } }) : fake(url, init);
    await savePennylaneToken(A.ctx, est2, TOKEN, db, other);
    const before2 = (await runs(est2)).length;
    expect(before2).toBe(1);
    const r = await disconnectConnector(A.ctx, "pennylane", est1);
    expect(r.recordsDeleted).toBe(1);
    expect(r.historyDeleted).toBeGreaterThan(5);
    const c = await conn(est1);
    expect(c).toMatchObject({
      status: "disabled",
      secretEnc: null,
      autoSync: false,
      nextSyncAt: null,
      consecutiveFailures: 0,
      lastSyncAt: null,
    });
    expect(await runs(est1)).toHaveLength(0);
    expect(
      await db.select().from(schema.pennylaneRecords).where(eq(schema.pennylaneRecords.establishmentId, est1)),
    ).toHaveLength(0);
    expect(await runs(est2)).toHaveLength(before2);
    expect(
      (await db.select().from(schema.pennylaneRecords).where(eq(schema.pennylaneRecords.establishmentId, est2))).length,
    ).toBe(1);
    const d = await connectorDetail(A.ctx, "pennylane");
    expect(d!.connections.find((x) => x.establishmentId === est1)!.health).toBe("disabled");
    await expect(disconnectConnector(A.ctx, "thefork", null)).rejects.toThrow(/rien à déconnecter/);
    await expect(disconnectConnector(A.ctx, "cashpad", null)).rejects.toThrow(/Choisissez l'établissement/);
    await expect(disconnectConnector(A.ctx, "pennylane", null)).rejects.toThrow(ConnectError);
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.organizationId, A.ctx.organizationId),
          eq(schema.auditLog.action, "pennylane.disconnect"),
        ),
      );
    expect(audit.at(-1)!.after).toMatchObject({ historyDeleted: r.historyDeleted, recordsDeleted: 1 });
  });
});
