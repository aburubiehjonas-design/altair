import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { savePennylaneToken } from "@/lib/services/finance/pennylane-connexion";
import { runPennylaneChanges } from "@/lib/services/finance/pennylane-changes";
import { type Fetcher } from "@/lib/pennylane/client";
import { makeTenant, resetTestDatabase } from "./helpers";

// Lot 6 « Pennylane dans ALTAIR » : temps réel par les journaux de changements. Aucun réseau.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const TOKEN = "pl_test_0123456789abcdefWXYZ";
let changes: { processed_at: string }[] = [];
let operations: { processed_at: string }[] = [];
const paths: string[] = [];
const res = (status: number, body: unknown): Awaited<ReturnType<Fetcher>> => ({
  status,
  headers: { get: () => null },
  text: async () => JSON.stringify(body),
});
const fake: Fetcher = async (url) => {
  const u = new URL(url);
  const path = u.pathname.replace(/^.*\/v2/, "");
  paths.push(path + (u.searchParams.get("start_date") ? `?${u.searchParams.get("start_date")}` : ""));
  if (path === "/me") return res(200, { user: { first_name: "T" }, company: { id: 3, name: "Bistrot SAS" } });
  if (path === "/changelogs/supplier_invoices") return res(200, { items: changes, has_more: false, next_cursor: null });
  if (path === "/changelogs/transactions") return res(200, { items: operations, has_more: false, next_cursor: null });
  return res(200, { items: [], has_more: false, next_cursor: null });
};
const IC = schema.integrationConnections;
const cfg = async () =>
  (await db.select().from(IC).where(eq(IC.establishmentId, est)))[0]!.publicConfig as Record<string, unknown>;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("TempsReel");
  const co = (await createCompany(A.ctx, { legalName: "Bistrot SAS" })).id;
  est = (await createEstablishment(A.ctx, { companyId: co, name: "Bistrot" })).id;
  await savePennylaneToken(A.ctx, est, TOKEN, db, fake);
});
afterAll(async () => {
  await pool.end();
});

describe("Pennylane dans ALTAIR, lot 6 : temps réel", () => {
  it("rien sans lecture automatique ; premier passage pose le repère ; relit seulement après un vrai changement", async () => {
    await db.update(IC).set({ autoSync: false }).where(eq(IC.establishmentId, est));
    expect(await runPennylaneChanges(new Date("2026-12-17T10:00:00Z"), db, fake)).toEqual({
      connections: 0,
      synced: 0,
    });
    await db.update(IC).set({ autoSync: true }).where(eq(IC.establishmentId, est));
    expect(await runPennylaneChanges(new Date("2026-12-17T10:00:00Z"), db, fake)).toEqual({
      connections: 1,
      synced: 0,
    });
    expect((await cfg()).changesSince).toBe("2026-12-17T10:00:00.000Z");
    // Le changement « à partir de » déjà vu ne relance pas la lecture.
    changes = [{ processed_at: "2026-12-17T10:00:00.000Z" }];
    paths.length = 0;
    expect(await runPennylaneChanges(new Date("2026-12-17T10:05:00Z"), db, fake)).toEqual({
      connections: 1,
      synced: 0,
    });
    expect(paths).toContain("/changelogs/supplier_invoices?2026-12-17T10:00:00.000Z");
    changes = [{ processed_at: "2026-12-17T10:00:00.000Z" }, { processed_at: "2026-12-17T10:03:12.000Z" }];
    paths.length = 0;
    expect(await runPennylaneChanges(new Date("2026-12-17T10:10:00Z"), db, fake)).toEqual({
      connections: 1,
      synced: 1,
    });
    expect(paths).toContain("/supplier_invoices");
    // Audit Finance FI-12 : seule la liste qui a changé est relue, les autres gardent leur dernier résultat.
    expect(paths).not.toContain("/customer_invoices");
    expect(paths).not.toContain("/transactions");
    expect(Object.keys((await cfg()).lastSync as object).sort()).toEqual([
      "bank_account",
      "customer_invoice",
      "supplier_invoice",
      "transaction",
    ]);
    expect((await cfg()).changesSince).toBe("2026-12-17T10:03:12.000Z");
    // Audit ChatGPT OPS-11 : le résultat de la lecture reste enregistré (seul le repère est écrit après elle).
    expect((await cfg()).lastSync).toBeTruthy();
  });

  it("un repère par journal : une opération plus récente ne cache pas une facture changée juste avant (C12-049)", async () => {
    operations = [{ processed_at: "2026-12-17T10:15:02.000Z" }];
    expect((await runPennylaneChanges(new Date("2026-12-17T10:15:05Z"), db, fake)).synced).toBe(1);
    // Changée à 10:15:01, juste après la lecture du journal des factures.
    changes = [{ processed_at: "2026-12-17T10:15:01.000Z" }];
    paths.length = 0;
    expect((await runPennylaneChanges(new Date("2026-12-17T10:20:00Z"), db, fake)).synced).toBe(1);
    expect(paths).toContain("/supplier_invoices");
    expect(paths).not.toContain("/transactions");
    paths.length = 0;
    expect((await runPennylaneChanges(new Date("2026-12-17T10:25:00Z"), db, fake)).synced).toBe(0);
    operations = [];
  });

  it("repère expiré (422) : lecture complète avant le nouveau repère", async () => {
    let expired = true;
    const f422: Fetcher = async (url, init) => {
      if (expired && new URL(url).pathname.endsWith("/changelogs/supplier_invoices")) {
        expired = false;
        return res(422, { error: "start_date too old" });
      }
      return fake(url, init);
    };
    paths.length = 0;
    expect(await runPennylaneChanges(new Date("2026-12-17T11:00:00Z"), db, f422)).toEqual({
      connections: 1,
      synced: 1,
    });
    expect(paths).toContain("/supplier_invoices");
    expect((await cfg()).changesSince).toBe("2026-12-17T11:00:00.000Z");
    expect((await cfg()).lastSync).toBeTruthy();
  });
});
