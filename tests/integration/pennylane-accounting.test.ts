import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { savePennylaneToken } from "@/lib/services/finance/pennylane-connexion";
import {
  exportStatus,
  ledgerEntryLines,
  listJournals,
  listLedgerEntries,
  requestExport,
} from "@/lib/services/finance/accounting-ledger";
import { type Fetcher } from "@/lib/pennylane/client";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

// Lot 5 « Pennylane dans ALTAIR » : la comptabilité lue, exports FEC et grand livre. Aucun réseau.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, bare: string;
const TOKEN = "pl_test_0123456789abcdefWXYZ";
const seen: { method: string; url: URL; body: unknown }[] = [];
const res = (status: number, body: unknown = ""): Awaited<ReturnType<Fetcher>> => ({
  status,
  headers: { get: () => null },
  text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
});
const fake: Fetcher = async (url, init) => {
  const u = new URL(url);
  const path = u.pathname.replace(/^.*\/v2/, "");
  seen.push({ method: init.method ?? "GET", url: u, body: init.body ? JSON.parse(String(init.body)) : null });
  if (path === "/me") return res(200, { user: { first_name: "T" }, company: { id: 3, name: "Bistrot SAS" } });
  if (path === "/journals") return res(200, { items: [{ id: 11, code: "HA", label: "Achats", type: "purchase" }] });
  if (path === "/ledger_entries")
    return res(200, {
      items: [{ id: 9501, date: "2026-12-10", label: "Marée F-7", piece_number: "F-7", journal: { id: 11 } }],
      has_more: true,
      next_cursor: "abc123",
    });
  if (path === "/ledger_entries/9501/ledger_entry_lines")
    return res(200, {
      items: [
        { label: "Poisson", debit: "50.00", credit: "0.00", ledger_account: { number: "601000" } },
        { label: "Marée", debit: "0.00", credit: "50.00", ledger_account: { number: "401MAREE" } },
      ],
    });
  // Écriture de paie sur deux pages (plus de 100 lignes) ; un montant illisible.
  if (path === "/ledger_entries/9502/ledger_entry_lines")
    return new URL(url).searchParams.get("cursor")
      ? res(200, { items: [{ label: "Net", debit: null, credit: "7.00", ledger_account: { number: "421" } }] })
      : res(200, {
          items: [{ label: "Brut", debit: "7.00", credit: "0.00", ledger_account: { number: "641" } }],
          has_more: true,
          next_cursor: "p2",
        });
  if (path === "/exports/fecs" && init.method === "POST") return res(201, { id: 77, status: "pending" });
  if (path === "/exports/fecs/77")
    return res(200, { id: 77, status: "ready", file_url: "https://files.example.com/fec.txt" });
  if (path === "/exports/general_ledgers/78")
    return res(200, { id: 78, status: "ready", file_url: "http://evil.local/x" });
  return res(200, { items: [] });
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Compta");
  B = await makeTenant("Voisin");
  const co = (await createCompany(A.ctx, { legalName: "Bistrot SAS" })).id;
  est = (await createEstablishment(A.ctx, { companyId: co, name: "Bistrot" })).id;
  bare = (await createEstablishment(A.ctx, { companyId: co, name: "Sans Pennylane" })).id;
  await savePennylaneToken(A.ctx, est, TOKEN, db, fake);
});
afterAll(async () => {
  await pool.end();
});

describe("Pennylane dans ALTAIR, lot 5 : comptabilité", () => {
  it("écritures filtrées par période et journal, page suivante, lignes", async () => {
    seen.length = 0;
    const l = await listLedgerEntries(A.ctx, est, { from: "2026-12-01", to: "2026-12-17", journalId: "11" }, db, fake);
    expect(l).toEqual({
      entries: [{ id: "9501", date: "2026-12-10", label: "Marée F-7", pieceNumber: "F-7", journalId: "11" }],
      next: "abc123",
    });
    expect(JSON.parse(seen[0]!.url.searchParams.get("filter")!)).toEqual([
      { field: "date", operator: "gteq", value: "2026-12-01" },
      { field: "date", operator: "lteq", value: "2026-12-17" },
      { field: "journal_id", operator: "eq", value: "11" },
    ]);
    expect(await listJournals(A.ctx, est, db, fake)).toEqual([{ id: "11", code: "HA", label: "Achats" }]);
    expect(await ledgerEntryLines(A.ctx, est, "9501", db, fake)).toEqual([
      { account: "601000", label: "Poisson", debit: "50.00", credit: "0.00" },
      { account: "401MAREE", label: "Marée", debit: "0.00", credit: "50.00" },
    ]);
    // C19-046 : toutes les pages sont lues, un montant illisible reste inconnu (jamais 0).
    expect(await ledgerEntryLines(A.ctx, est, "9502", db, fake)).toEqual([
      { account: "641", label: "Brut", debit: "7.00", credit: "0.00" },
      { account: "421", label: "Net", debit: null, credit: "7.00" },
    ]);
    await expect(listLedgerEntries(B.ctx, est, { from: "2026-12-01", to: "2026-12-17" }, db, fake)).rejects.toThrow();
  });

  it("export FEC : demande journalisée, lien prêt ; lien douteux refusé", async () => {
    seen.length = 0;
    expect(await requestExport(A.ctx, est, "fec", "2026-01-01", "2026-12-17", db, fake)).toBe("77");
    expect(seen[0]!.body).toEqual({ period_start: "2026-01-01", period_end: "2026-12-17" });
    expect(await exportStatus(A.ctx, est, "fec", "77", db, fake)).toEqual({
      status: "ready",
      url: "https://files.example.com/fec.txt",
    });
    expect(await exportStatus(A.ctx, est, "gl", "78", db, fake)).toEqual({ status: "pending", url: null });
    await expect(requestExport(A.ctx, est, "fec", "2026-12-17", "2026-01-01", db, fake)).rejects.toThrow(/Période/);
    // C19-070 : sans Pennylane, le refus se distingue d'une panne (l'écran propose de relier).
    await expect(requestExport(A.ctx, bare, "fec", "2026-01-01", "2026-12-17", db, fake)).rejects.toMatchObject({
      code: "introuvable",
    });
    expect(await exportStatus(A.ctx, bare, "fec", "77", db, fake)).toBeNull();
    const acts = (await db.select().from(schema.auditLog)).map((a) => a.action);
    expect(acts).toContain("pennylane.export.fec");
    // Audit sécurité N-09 : un responsable ou un compte « lecture » voit la finance mais n'exporte pas toute la comptabilité.
    for (const role of ["manager", "viewer"] as const) {
      await expect(
        requestExport({ ...A.ctx, role, permissions: null }, est, "fec", "2026-01-01", "2026-12-17", db, fake),
      ).rejects.toBeInstanceOf(PermissionDeniedError);
      await expect(
        exportStatus({ ...A.ctx, role, permissions: null }, est, "fec", "77", db, fake),
      ).rejects.toBeInstanceOf(PermissionDeniedError);
    }
    await expect(
      requestExport(
        { ...A.ctx, role: "accountant", permissions: null },
        est,
        "fec",
        "2026-01-01",
        "2026-12-17",
        db,
        fake,
      ),
    ).resolves.toBe("77");
  });
});
