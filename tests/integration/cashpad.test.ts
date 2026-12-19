import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import {
  CashpadError,
  cashpadToday,
  confirmCashpadUnit,
  disconnectCashpad,
  getCashpadSettings,
  runCashpadSync,
  saveCashpadAccess,
  syncCashpad,
} from "@/lib/services/finance/cashpad";
import { connectorDetail } from "@/lib/services/account/connect";
import type { Fetcher } from "@/lib/cashpad/client";
import { makeTenant, resetTestDatabase } from "./helpers";

// Caisse Cashpad (v0.634.11) : accès par établissement, clôtures lues vers les ventes, journée en direct. Aucun réseau.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, est2: string;
const calls: string[] = [];
const tax = (rate: number, ttc: number, ht: number) => ({ rate, total_with_taxes: ttc, total_without_taxes: ht });
const receipt = (n: number, ttc: number) => ({
  sequential_id: n,
  date_closed: "2026-12-18T12:31:00+01:00",
  total_with_taxes: ttc,
  nb_seats: 2,
  owner: { name: "Julie" },
  items: [
    { quantity: 1, final_price: ttc, product: { name: "Plat du jour", id: "P1" }, taxes: [tax(10, ttc, ttc / 1.1)] },
  ],
  taxes: [tax(10, ttc, ttc / 1.1)],
  payments: [{ paymentmethod: { name: "CB" }, amount: ttc }],
});
let closures = [{ sequential_id: 1, range_begin_date: "2026-12-17T10:00:00+01:00" }];
const archives: Record<string, unknown> = {
  "1": {
    sequential_id: 1,
    range_begin_date: "2026-12-17T10:00:00+01:00",
    total: { total_with_taxes: 22 },
    receipts: [receipt(10, 22)],
  },
  "2": {
    sequential_id: 2,
    range_begin_date: "2026-12-18T10:00:00+01:00",
    total: { total_with_taxes: 33 },
    receipts: [receipt(20, 11), receipt(21, 22), { ...receipt(22, 5), cancelled: true }],
  },
};
const status = 200;
const fake: Fetcher = async (url) => {
  const u = new URL(url);
  calls.push(`${u.hostname}${u.pathname}`);
  const body = (data: unknown) => ({ status, text: async () => JSON.stringify({ data }) });
  if (u.searchParams.get("apiuser_token") !== "cle-api-cashpad-1234") return { status: 401, text: async () => "" };
  if (u.pathname.endsWith("/archives")) {
    const from = Number(u.searchParams.get("start_sequential_id") ?? 0);
    return body(closures.filter((c) => c.sequential_id >= from));
  }
  if (u.pathname.endsWith("/archive_content")) return body(archives[u.searchParams.get("sequential_id")!]);
  if (u.pathname.endsWith("/live_data"))
    return body({
      total: { total_with_taxes: 120.5, total_without_taxes: 109.55, nb_receipts: 4, nb_seats: 7 },
      payments: [
        { paymentmethod: { name: "CB" }, amount: 100 },
        { paymentmethod: { name: "Espèces" }, amount: 20.5 },
      ],
    });
  return { status: 404, text: async () => "" };
};
const access = { baseUrl: "", installationId: "INST42", email: "api@resto.example", token: "cle-api-cashpad-1234" };
const NOW = new Date("2026-12-19T09:00:00Z");

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Caisse");
  B = await makeTenant("Voisin");
  const co = (await createCompany(A.ctx, { legalName: "Bistrot SAS" })).id;
  est = (await createEstablishment(A.ctx, { companyId: co, name: "Bistrot" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co, name: "Annexe" })).id;
});
afterAll(async () => {
  await pool.end();
});

const salesOf = (e: string) =>
  db
    .select()
    .from(schema.salesEntries)
    .where(
      and(eq(schema.salesEntries.organizationId, A.ctx.organizationId), eq(schema.salesEntries.establishmentId, e)),
    );

describe("Caisse Cashpad", () => {
  it("refuse une adresse qui n'est pas un serveur Cashpad, sans rien enregistrer", async () => {
    await expect(
      saveCashpadAccess(A.ctx, est, { ...access, baseUrl: "https://evil.example" }, db, fake),
    ).rejects.toThrow(CashpadError);
    expect((await getCashpadSettings(A.ctx, est)).linked).toBe(false);
  });

  it("une clé refusée par Cashpad : « En erreur », aucune vente", async () => {
    const r = await saveCashpadAccess(A.ctx, est2, { ...access, token: "mauvaise-cle-0000" }, db, fake);
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/refuse ces identifiants/);
    expect((await getCashpadSettings(A.ctx, est2)).status).toBe("error");
  });

  it("relie l'établissement, montre un vrai montant et attend la confirmation avant d'importer", async () => {
    const r = await saveCashpadAccess(A.ctx, est, access, db, fake);
    expect(r).toMatchObject({ ok: true, closures: 1, needsUnit: true });
    expect(calls.every((c) => c.startsWith("www6.cashpad.net/api/salesdata/v2/INST42/"))).toBe(true);
    const st = await getCashpadSettings(A.ctx, est);
    expect(st).toMatchObject({ linked: true, status: "pending_verification", tokenHint: "1234", amountUnit: null });
    expect(st.sample).toMatchObject({ eur: "22.00", cents: "0.22" });
    // Clé jamais stockée en clair.
    const [row] = await db
      .select()
      .from(schema.integrationConnections)
      .where(eq(schema.integrationConnections.establishmentId, est));
    expect(row!.secretEnc).not.toContain("cle-api");
    expect(JSON.stringify(row!.publicConfig)).not.toContain("cle-api");
    const pending = await syncCashpad(A.ctx, est, db, fake);
    expect(pending.error).toMatch(/Confirmez/);
    expect(await salesOf(est)).toHaveLength(0);
  });

  it("après confirmation, chaque clôture arrive dans les ventes, une seule fois", async () => {
    await confirmCashpadUnit(A.ctx, est, "eur");
    const r1 = await syncCashpad(A.ctx, est, db, fake);
    expect(r1).toMatchObject({ closures: 1, imported: 1, tickets: 1, error: null });
    closures = [...closures, { sequential_id: 2, range_begin_date: "2026-12-18T10:00:00+01:00" }];
    const r2 = await syncCashpad(A.ctx, est, db, fake);
    expect(r2).toMatchObject({ closures: 1, imported: 1, tickets: 2 });
    const rows = await salesOf(est);
    expect(rows.map((x) => x.ticketRef).sort()).toEqual(["CP-10", "CP-20", "CP-21"]);
    expect(rows.find((x) => x.ticketRef === "CP-20")).toMatchObject({
      businessDate: "2026-12-18",
      amountTtc: "11.0000",
      serverName: "Julie",
      product: "Plat du jour",
      formatVersion: 2,
    });
    const batches = await db
      .select()
      .from(schema.salesImportBatches)
      .where(eq(schema.salesImportBatches.establishmentId, est));
    expect(batches.map((b) => b.source)).toEqual(["cashpad", "cashpad"]);
    // Relecture : rien de nouveau, rien en double.
    const r3 = await syncCashpad(A.ctx, est, db, fake);
    expect(r3.closures).toBe(0);
    expect(await salesOf(est)).toHaveLength(3);
    const st = await getCashpadSettings(A.ctx, est);
    expect(st.status).toBe("connected");
    expect(st.closures[0]).toMatchObject({ sequentialId: 2, result: "imported", tickets: 2 });
    expect(st.closures[0]!.note).toMatch(/annulé/);
  });

  it("le planificateur lit aussi la caisse (sans personne connectée)", async () => {
    closures = [...closures, { sequential_id: 3, range_begin_date: "2026-12-18T19:00:00+01:00" }];
    archives["3"] = { sequential_id: 3, range_begin_date: "2026-12-18T19:00:00+01:00", receipts: [receipt(30, 15)] };
    const [c] = await db
      .select()
      .from(schema.integrationConnections)
      .where(eq(schema.integrationConnections.establishmentId, est));
    const r = await runCashpadSync(c!, { userId: null, trigger: "auto" }, db, fake, NOW);
    expect(r).toMatchObject({ imported: 1, tickets: 1 });
    const [batch] = await db
      .select()
      .from(schema.salesImportBatches)
      .where(eq(schema.salesImportBatches.fileName, "Cashpad clôture n° 3 du 18/12/2026"));
    expect(batch!.importedBy).toBe(A.userId);
  });

  it("journée en cours : chiffres provisoires avec leur source, jamais enregistrés", async () => {
    const t = await cashpadToday(A.ctx, est, NOW, db, fake);
    expect(t.error).toBeNull();
    const v = Object.fromEntries(t.figures.map((f) => [f.key, f.value]));
    expect(v).toMatchObject({
      cashpad_live_ttc: "120.50",
      cashpad_live_ht: "109.55",
      cashpad_live_tickets: "4",
      cashpad_live_covers: "7",
      cashpad_live_avg: "30.13",
      cashpad_live_cover_avg: "17.21",
    });
    expect(t.figures.every((f) => f.status === "provisional" && f.sources.length > 0)).toBe(true);
    expect(t.payments.map((f) => [f.label, f.value])).toEqual([
      ["CB", "100.00"],
      ["Espèces", "20.50"],
    ]);
  });

  it("le centre des connexions voit Cashpad par établissement, une autre organisation rien", async () => {
    const d = await connectorDetail(A.ctx, "cashpad");
    expect(d!.perEstablishment).toBe(true);
    expect(d!.connections.find((c) => c.establishmentId === est)!.hasSecret).toBe(true);
    await expect(getCashpadSettings(B.ctx, est)).rejects.toThrow();
  });

  it("déconnexion : clé effacée, ventes déjà importées gardées", async () => {
    await disconnectCashpad(A.ctx, est);
    const st = await getCashpadSettings(A.ctx, est);
    expect(st).toMatchObject({ linked: false, status: "disabled", tokenHint: null });
    expect(await salesOf(est)).toHaveLength(4);
    await expect(syncCashpad(A.ctx, est, db, fake)).rejects.toThrow(/pas relié/);
  });
});
