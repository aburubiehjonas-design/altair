import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/structure";
import { savePennylaneToken, syncPennylane } from "@/lib/services/pennylane";
import { IntegrationError, disconnectApp, integrationHub, testIntegration } from "@/lib/services/integrations-hub";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import type { Fetcher } from "@/lib/pennylane/client";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const TOKEN = "pl_test_hub_0123456789abcdefgh";
const res = (status: number, body: unknown): Awaited<ReturnType<Fetcher>> => ({ status, headers: { get: () => null }, text: async () => JSON.stringify(body) });
let down = false;
const fake: Fetcher = async (url, init) => {
  if (down) return res(401, { error: "unauthorized" });
  if (init.headers.Authorization !== `Bearer ${TOKEN}`) return res(401, {});
  const path = new URL(url).pathname.replace(/^.*\/v2/, "");
  if (path === "/me") return res(200, { company: { id: 9, name: "Hub SAS" } });
  if (path.endsWith("_invoices") || path === "/transactions" || path === "/bank_accounts") return res(200, { has_more: false, next_cursor: null, items: [] });
  return res(403, {});
};
const card = async (key: string, ctx = A.ctx) => (await integrationHub(ctx)).cards.find((c) => c.app.key === key)!;
const alerts = async () => db.select().from(schema.notifications).where(and(eq(schema.notifications.organizationId, A.ctx.organizationId), eq(schema.notifications.kind, "connexion_perdue")));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Hub");
  B = await makeTenant("Voisin hub");
  const co = await createCompany(A.ctx, { legalName: "Hub SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bastille" })).id;
});
afterAll(async () => { await pool.end(); });

describe("page Intégrations", () => {
  it("rien n'est affiché connecté sans échange réel ; caisses et fournisseurs attendent l'accès de l'éditeur", async () => {
    const h = await integrationHub(A.ctx);
    expect(h.summary.connected).toBe(0);
    expect(h.cards.some((c) => c.state === "connected")).toBe(false);
    for (const k of ["cashpad", "lightspeed", "zelty", "laddition", "metro", "transgourmet", "sysco", "pomona", "thefork", "zenchef"]) expect((await card(k)).state).toBe("waiting");
    expect(await card("pennylane")).toMatchObject({ state: "available", canConnect: true, canTest: false, canDisconnect: false, account: null, lastSyncAt: null });
    expect((await card("cashpad")).fallback?.href).toBe("/ventes");
    // Chaque rubrique du cahier des charges a ses cartes, chaque carte a ses paramètres avancés.
    expect(new Set(h.cards.map((c) => c.app.section)).size).toBe(8);
    expect(h.cards.every((c) => c.advancedHref?.startsWith("/connect/"))).toBe(true);
  });

  it("connexion par jeton : compte renvoyé par l'éditeur, test réel noté dans l'historique", async () => {
    await savePennylaneToken(A.ctx, est, TOKEN, db, fake);
    const c = await card("pennylane");
    expect(c).toMatchObject({ state: "connected", account: "Hub SAS", canTest: true });
    expect(c.establishments).toEqual([{ id: est, name: "Bastille", state: "connected", account: "Hub SAS" }]);
    expect((await card("banques")).state).toBe("connected");
    const r = await testIntegration(A.ctx, "pennylane", est, db, { pennylane: fake });
    expect(r).toEqual({ ok: true, message: "Pennylane répond : société Hub SAS." });
    const runs = await db.select().from(schema.integrationSyncRuns).where(eq(schema.integrationSyncRuns.establishmentId, est));
    expect(runs.find((x) => (x.counts as Record<string, number>).test === 1)).toMatchObject({ outcome: "success", trigger: "manual", userId: A.ctx.userId });
    // Aucun secret dans ce que la page reçoit.
    expect(JSON.stringify(await integrationHub(A.ctx))).not.toContain(TOKEN);
  });

  it("panne : carte « À reconnecter » et une seule alerte par panne", async () => {
    await syncPennylane(A.ctx, est, db, fake);
    down = true;
    const r = await testIntegration(A.ctx, "pennylane", est, db, { pennylane: fake });
    expect(r.ok).toBe(false);
    const c = await card("pennylane");
    expect(c.state).toBe("error");
    expect(c.error).toBeTruthy();
    expect(c.canConnect).toBe(true);
    const first = await alerts();
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({ title: "Pennylane (Bastille) ne répond plus", href: "/connect", userId: A.ctx.userId });
    await testIntegration(A.ctx, "pennylane", est, db, { pennylane: fake });
    await syncPennylane(A.ctx, est, db, fake);
    expect(await alerts()).toHaveLength(1);
    down = false;
    expect((await testIntegration(A.ctx, "pennylane", est, db, { pennylane: fake })).ok).toBe(true);
    expect((await card("pennylane")).state).toBe("connected");
  });

  it("isolation : une autre organisation ne voit ni ne teste la connexion", async () => {
    expect((await card("pennylane", B.ctx)).state).toBe("available");
    await expect(testIntegration(B.ctx, "pennylane", est, db, { pennylane: fake })).rejects.toThrow();
    await expect(testIntegration({ ...A.ctx, role: "director" }, "pennylane", est, db, { pennylane: fake })).rejects.toThrow(PermissionDeniedError);
    await expect(testIntegration(A.ctx, "cashpad", null)).rejects.toThrow(IntegrationError);
    await expect(testIntegration(A.ctx, "gmail", null)).rejects.toThrow("Aucun accès enregistré");
  });

  it("déconnexion depuis la carte : accès effacé, la carte redevient « Non connecté »", async () => {
    const r = await disconnectApp(A.ctx, "pennylane", est);
    expect(r.recordsDeleted).toBeGreaterThanOrEqual(0);
    expect((await card("pennylane")).state).toBe("available");
  });
});
