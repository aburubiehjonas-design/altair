import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { NOT_EUROS, NO_DATE_OK } from "@/lib/platform/db-catalog";
import { makeTenant, resetTestDatabase } from "./helpers";

/**
 * Règles de rangement de la base (v0.461, ADR-288, migration 0238). Une nouvelle table ou colonne qui ne les respecte pas
 * fait échouer ce test : la base reste homogène sans relecture manuelle.
 */
beforeAll(async () => {
  await resetTestDatabase();
});
afterAll(async () => {
  await pool.end();
});

const q = async <T>(text: string, values: unknown[] = []) => (await pool.query(text, values)).rows as T[];

// Exceptions partagées avec Admin ALTAIR › Base de données › Santé (même règle, mesurée en direct).

describe("règles de la base", () => {
  it("chaque clé étrangère a son index (pas de lecture complète de table pour suivre un lien)", async () => {
    // Clé « même restaurant » (organization_id, col) de la v0.622 : l'index de col suffit (col désigne déjà une seule ligne
    // parente) ; on compare donc les colonnes de la clé sans organization_id.
    const rows = await q<{ fk: string }>(`
      WITH k AS (
        SELECT c.conrelid, c.conname, CASE WHEN c.conname LIKE '%\\_org\\_fk' THEN array_remove(c.conkey, (
          SELECT a.attnum FROM pg_attribute a WHERE a.attrelid = c.conrelid AND a.attname = 'organization_id')) ELSE c.conkey END AS cols
        FROM pg_constraint c WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace)
      SELECT k.conrelid::regclass::text || '.' || k.conname AS fk FROM k
      WHERE NOT EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = k.conrelid
          AND (i.indkey::int2[])[0:array_length(k.cols, 1) - 1] @> k.cols AND (i.indkey::int2[])[0:array_length(k.cols, 1) - 1] <@ k.cols)`);
    expect(rows.map((r) => r.fk)).toEqual([]);
  });

  it("les fonctions d'isolation qui cherchent un compte sont annoncées coûteuses à la base (C12-064)", async () => {
    // `CREATE OR REPLACE FUNCTION` remet le coût à 100 : la base contrôlerait de nouveau les comptes de tous les restaurants.
    const rows = await q<{ f: string; c: number }>(
      `SELECT proname AS f, procost::int AS c FROM pg_proc WHERE proname IN ('altair_tenant_user', 'altair_tenant_member') ORDER BY 1`,
    );
    expect(rows).toEqual([
      { f: "altair_tenant_member", c: 1000 },
      { f: "altair_tenant_user", c: 1000 },
    ]);
  });

  it("aucun nombre à virgule flottante (argent et quantités en numeric exact)", async () => {
    const rows = await q<{ c: string }>(`SELECT table_name || '.' || column_name AS c FROM information_schema.columns
      WHERE table_schema = 'public' AND data_type IN ('real', 'double precision')`);
    expect(rows.map((r) => r.c)).toEqual([]);
  });

  it("l'argent en numeric(19,x) partout", async () => {
    const rows = await q<{ c: string }>(`SELECT table_name || '.' || column_name AS c FROM information_schema.columns
      WHERE table_schema = 'public' AND data_type = 'numeric' AND column_name ~ '(amount|price|cost|total|_ht$|_ttc$|salary|fee|budget)'
        AND numeric_precision IS DISTINCT FROM 19`);
    expect(rows.map((r) => r.c).filter((c) => !NOT_EUROS.includes(c))).toEqual([]);
  });

  it("toutes les dates sont avec fuseau horaire", async () => {
    const rows = await q<{ c: string }>(`SELECT table_name || '.' || column_name AS c FROM information_schema.columns
      WHERE table_schema = 'public' AND data_type = 'timestamp without time zone'`);
    expect(rows.map((r) => r.c)).toEqual([]);
  });

  it("chaque table dit quand une ligne est née (created_at ou une date équivalente)", async () => {
    const rows = await q<{ t: string }>(`
      SELECT c.relname AS t FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND c.relname NOT LIKE '\\_\\_%'
        AND NOT EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped AND a.atttypid = 'timestamptz'::regtype)`);
    expect(rows.map((r) => r.t).filter((t) => !NO_DATE_OK.includes(t))).toEqual([]);
  });

  it("les listes fermées et formats d'heure sont imposés par la base", async () => {
    const rows = await q<{ conname: string }>(
      `SELECT conname FROM pg_constraint WHERE contype = 'c' AND connamespace = 'public'::regnamespace`,
    );
    const names = new Set(rows.map((r) => r.conname));
    for (const ck of [
      "establishments_kind_ck",
      "equipment_kind_ck",
      "clock_qr_settings_photo_mode_ck",
      "planning_absences_kind_ck",
      "absence_requests_kind_ck",
      "job_openings_contract_kind_ck",
      "candidates_source_ck",
      "reservations_source_ck",
      "leads_source_ck",
      "leads_event_kind_ck",
      "quotes_event_kind_ck",
      "lead_activities_kind_ck",
      "customers_consent_source_ck",
      "purchase_items_unit_ck",
      "supplier_offer_prices_content_unit_ck",
      "price_request_lines_unit_ck",
      "platform_catalog_items_unit_ck",
      "platform_catalog_offers_content_unit_ck",
      "recipes_yield_unit_ck",
      "recipe_versions_yield_unit_ck",
      "quotes_event_time_ck",
      "reservation_waitlist_offered_time_ck",
    ])
      expect(names, ck).toContain(ck);
  });

  it("les tables mortes ont disparu", async () => {
    const rows = await q<{ t: string }>(
      `SELECT relname AS t FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relname IN ('haccp_access_codes', 'shift_swaps')`,
    );
    expect(rows).toEqual([]);
  });

  it("e-mail, téléphone et SIRET sont rangés sous une seule forme par la base", async () => {
    const t = await makeTenant("Règles");
    const org = { id: t.ctx.organizationId };
    const [s] = await q<{ email: string; phone: string }>(
      `INSERT INTO suppliers (organization_id, name, email, phone, created_by) VALUES ($1, 'Fournisseur', '  Commandes@Exemple.FR ', '06.12.34.56.78', $2) RETURNING email, phone`,
      [org.id, t.ctx.userId],
    );
    expect(s).toEqual({ email: "commandes@exemple.fr", phone: "+33612345678" });
    const [u] = await q<{ phone: string }>(
      `UPDATE suppliers SET phone = '+44 20 7946 0958' WHERE organization_id = $1 RETURNING phone`,
      [org.id],
    );
    expect(u!.phone).toBe("+442079460958");
    const [k] = await q<{ phone: string }>(
      `UPDATE suppliers SET phone = 'standard' WHERE organization_id = $1 RETURNING phone`,
      [org.id],
    );
    expect(k!.phone).toBe("standard");
  });
});
