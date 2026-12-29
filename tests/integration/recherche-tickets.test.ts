/** C10-162 : un mot qui ne peut pas être dans un numéro de ticket ne relit plus toutes les ventes. Données fictives. */
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import { db, pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { globalSearch } from "@/lib/services/core/search";
import { ticketPossible } from "@/lib/services/core/search-pieces";
import { makeTenant, resetTestDatabase } from "./helpers";

const JOUR = "2026-12-29";
type Tenant = Awaited<ReturnType<typeof makeTenant>>;
let A: Tenant, B: Tenant;
let est: string, est2: string, estB: string;

const vendre = (t: Tenant, e: string, day: string, ref: string) =>
  db.execute(sql`WITH b AS (INSERT INTO sales_import_batches (organization_id, establishment_id, source, file_name, file_sha256, row_count, total_ht, total_ttc, period_from, period_to, status, imported_by)
      VALUES (${t.ctx.organizationId}, ${e}, 'csv', 'essai.csv', ${`${e}${day}${ref}`}, 1, 10, 11, ${day}, ${day}, 'completed', ${t.ctx.userId}) RETURNING id)
    INSERT INTO sales_entries (organization_id, establishment_id, batch_id, ticket_ref, business_date, amount_ht, vat_amount, amount_ttc, vat_rate, row_hash, data_status, category)
    SELECT ${t.ctx.organizationId}, ${e}, id, ${ref}, ${day}, 10, 1, 11, 10, ${`${e}${day}${ref}`}, 'real_unvalidated', 'Plats' FROM b`);
const tickets = async (q: string) =>
  ((await globalSearch(A.ctx, q, JOUR)).groups.find((g) => g.key === "tickets")?.items ?? []).map((x) => x.title);
/** Lectures des ventes par numéro de ticket. */
async function lectures(f: () => Promise<unknown>) {
  const spy = vi.spyOn(Client.prototype, "query");
  await f();
  const n = spy.mock.calls.filter(([q]) => {
    const texte = typeof q === "string" ? q : ((q as { text?: string }).text ?? "");
    return /from "sales_entries"/.test(texte) && /ticket_ref/.test(texte);
  }).length;
  spy.mockRestore();
  return n;
}

beforeAll(async () => {
  await resetTestDatabase();
  [A, B] = [await makeTenant("Tickets A"), await makeTenant("Tickets B")];
  const lieu = async (t: Tenant, name: string) => {
    const c = await createCompany(t.ctx, { legalName: `${name} SAS` });
    return (await createEstablishment(t.ctx, { companyId: c.id, name })).id;
  };
  [est, est2, estB] = [await lieu(A, "Un"), await lieu(A, "Deux"), await lieu(B, "Trois")];
  await vendre(A, est, "2026-03-02", "T12-0045");
  await vendre(A, est, "2026-12-28", "T12-0046");
  await vendre(B, estB, "2026-12-28", "PLANNING-1");
});
afterAll(() => pool.end());

describe("tickets dans la recherche générale", () => {
  it("un numéro se trouve comme avant, entier ou en partie", async () => {
    expect(await tickets("T12-0045")).toEqual(["Ticket T12-0045"]);
    expect(await tickets("t12-00")).toEqual(["Ticket T12-0046", "Ticket T12-0045"]);
    expect(await tickets("0045")).toEqual(["Ticket T12-0045"]);
  });

  it("un mot ordinaire ne relit plus les ventes, et l'autre société ne change rien", async () => {
    expect(await tickets("planning")).toEqual([]);
    expect(await lectures(() => tickets("planning"))).toBe(0);
    expect(await ticketPossible(A.ctx.organizationId, [est, est2], "planning", JOUR, db)).toBe(false);
    expect(await ticketPossible(B.ctx.organizationId, [estB], "planning", JOUR, db)).toBe(true);
  });

  it("un ticket écrit autrement se trouve dès qu'il arrive, aujourd'hui ou à une ancienne date", async () => {
    await vendre(A, est, JOUR, "Été-7");
    expect(await tickets("ete-7")).toEqual(["Ticket Été-7"]);
    expect(await tickets("cœur")).toEqual([]);
    await vendre(A, est2, "2025-01-05", "CŒUR 3");
    expect(await tickets("coeur 3")).toEqual(["Ticket CŒUR 3"]);
  });
});
