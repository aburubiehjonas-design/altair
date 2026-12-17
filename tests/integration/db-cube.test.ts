import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { unzipSync, strFromU8 } from "fflate";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { cubeCatalog, domainOfEntity, exportCube, formatMeasure, runCube } from "@/lib/services/platform/db-cube";
import { DbExplorerError } from "@/lib/services/platform/db-explorer";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Lot 5 Base de données (v0.493, ADR-306) : cube de données, totaux calculés par PostgreSQL. Données fictives. */
let admin: Awaited<ReturnType<typeof makeTenant>>;
let client: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const now = new Date(Date.now() + 10 * 60_000); // après les écritures du jeu de test
const q = (text: string, v: unknown[] = []) => pool.query(text, v);

beforeAll(async () => {
  await resetTestDatabase();
  admin = await makeTenant("Plateforme");
  client = await makeTenant("Brasserie");
  await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, admin.userId));
  est = (
    await createEstablishment(client.ctx, {
      companyId: (await createCompany(client.ctx, { legalName: "Brasserie SAS" })).id,
      name: "Brasserie Lyon",
    })
  ).id;
  const sup = (
    await q(
      `INSERT INTO suppliers (organization_id, name, created_by) VALUES ($1, 'Primeurs Fictifs', $2) RETURNING id`,
      [client.org.id, client.userId],
    )
  ).rows[0].id;
  // Trois commandes envoyées (0,10 + 0,20 + 100,30 = 100,60 : une addition en flottant donnerait 100,60000000000001) et une annulée.
  for (const [n, ht, cancelled] of [
    ["C1", "0.10", false],
    ["C2", "0.20", false],
    ["C3", "100.30", false],
    ["C4", "999.00", true],
  ] as const) {
    await q(
      `INSERT INTO purchase_orders (organization_id, establishment_id, supplier_id, number, status, total_ht, ordered_at, cancelled_at, created_by, expected_date)
      VALUES ($1, $2, $3, $4, 'sent', $5, now(), $6, $7, current_date)`,
      [client.org.id, est, sup, n, ht, cancelled ? new Date() : null, client.userId],
    );
  }
});
afterAll(async () => {
  await pool.end();
});

describe("cube de données", () => {
  it("réservé au super-administrateur", async () => {
    await expect(runCube(client.userId, {})).rejects.toBeInstanceOf(DbExplorerError);
    await expect(exportCube(client.userId, {})).rejects.toBeInstanceOf(DbExplorerError);
  });

  it("achats par fournisseur et par mois : montants exacts, totaux par PostgreSQL, commandes annulées exclues", async () => {
    const c = await runCube(
      admin.userId,
      { sujet: "achats", lignes: "fournisseur", colonnes: "mois", mois: 3 },
      db,
      now,
    );
    expect(c.rows.map((r) => r.label)).toEqual(["Primeurs Fictifs"]);
    expect(c.total).toBe("100.60");
    expect(formatMeasure("euros", c.total)).toMatch(/^100,60\s€$/);
    const month = c.cols[0]!.key;
    expect(c.cell("Primeurs Fictifs", month)).toBe("100.60");
    const n = await runCube(
      admin.userId,
      { sujet: "achats", lignes: "client", colonnes: "statut", mesure: "commandes" },
      db,
      now,
    );
    expect(n.total).toBe("3");
  });

  it("activité du journal : domaine, filtre par client, dimensions et mesure inconnues remplacées", async () => {
    const c = await runCube(
      admin.userId,
      { sujet: "activite", lignes: "domaine", colonnes: "canal", org: client.org.id },
      db,
      now,
    );
    expect(c.rowDim.key).toBe("domaine");
    expect(Number(c.total)).toBeGreaterThan(0);
    const bad = await runCube(
      admin.userId,
      { sujet: "inconnu", lignes: "x; drop", colonnes: "y", mesure: "z" },
      db,
      now,
    );
    expect(bad.subject.key).toBe("activite");
    expect(bad.rowDim.key).not.toBe(bad.colDim.key);
  });

  it("chaque sujet se calcule sans erreur pour chaque dimension en ligne", async () => {
    for (const s of cubeCatalog()) {
      for (const d of s.dims) {
        for (const m of s.measures) {
          const c = await runCube(admin.userId, { sujet: s.key, lignes: d.key, mesure: m.key, mois: 12 }, db, now);
          expect(c.subject.key).toBe(s.key);
        }
      }
    }
  });

  it("export Excel : tout le cube avec la ligne Total, export inscrit au journal", async () => {
    const { file, name } = await exportCube(
      admin.userId,
      { sujet: "achats", lignes: "fournisseur", colonnes: "mois" },
      db,
      now,
    );
    expect(name).toMatch(/^altair-cube-achats-\d{4}-\d{2}-\d{2}\.xlsx$/);
    const sheet = strFromU8(unzipSync(file)["xl/worksheets/sheet1.xml"]!);
    expect(sheet).toContain("Primeurs Fictifs");
    expect(sheet).toContain("100.60");
    const log = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.action, "platform.db_cube_export"), eq(schema.auditLog.userId, admin.userId)));
    expect(log).toHaveLength(1);
  });

  it("range les types du journal dans un domaine", () => {
    expect(domainOfEntity("employee")).toBe("RH et planning");
    expect(domainOfEntity("purchase_order")).toBe("Achats et stocks");
    expect(domainOfEntity("auth")).toBe("Comptes et sécurité");
    expect(domainOfEntity("expense")).toBe("Finance et ventes");
    expect(domainOfEntity("zzz")).toBe("Autres");
  });
});
