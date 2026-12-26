import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { ORG_KEYS, ORG_KEYS_BLOQUANTES, ORG_KEYS_EXEMPT } from "@/lib/db/org-keys";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { makeTenant, resetTestDatabase } from "./helpers";

/**
 * Audit d'architecture ARC-02 (v0.624) : la base refuse qu'une ligne d'un restaurant pointe vers le salarié, le fournisseur,
 * le produit… d'un AUTRE restaurant (clés composites (organization_id, colonne) de la migration 0270). Données fictives.
 */
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let estA: string, estB: string, empA: string, supA: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Cles A");
  B = await makeTenant("Cles B");
  estA = (
    await createEstablishment(A.ctx, {
      companyId: (await createCompany(A.ctx, { legalName: "Cles A SAS" })).id,
      name: "Cles Paris",
    })
  ).id;
  estB = (
    await createEstablishment(B.ctx, {
      companyId: (await createCompany(B.ctx, { legalName: "Cles B SAS" })).id,
      name: "Cles Lyon",
    })
  ).id;
  empA = (
    await createEmployee(A.ctx, {
      establishmentId: estA,
      team: "Salle",
      firstName: "Alix",
      birthName: "Fictive",
      contract: {
        kind: "cdi",
        startDate: "2026-01-05",
        position: "Serveuse",
        weeklyHours: "35",
        hourlyRateGross: "13",
      },
    })
  ).id;
  supA = (await createSupplier(A.ctx, { name: "Fournisseur A" })).id;
});
afterAll(async () => {
  await pool.end();
});

/** Nom de la contrainte refusée par PostgreSQL (null si l'écriture passe). */
async function refusedBy(write: PromiseLike<unknown>): Promise<string | null> {
  try {
    await write;
    return null;
  } catch (e) {
    const cause = (e as { cause?: { constraint?: string } }).cause;
    return cause?.constraint ?? (e as { constraint?: string }).constraint ?? "autre erreur";
  }
}

const order = (organizationId: string, establishmentId: string, supplierId: string) =>
  db.insert(schema.purchaseOrders).values({
    organizationId,
    establishmentId,
    supplierId,
    expectedDate: "2026-03-02",
    createdBy: A.ctx.userId!,
  });

const shift = (organizationId: string, establishmentId: string, employeeId: string) =>
  db.insert(schema.shifts).values({
    createdBy: A.ctx.userId!,
    organizationId,
    establishmentId,
    employeeId,
    team: "Salle",
    date: "2026-03-02",
    startTime: "10:00",
    endTime: "15:00",
  });

describe("clés « même restaurant » (ARC-02)", () => {
  it("toutes les clés de la liste existent et sont validées", async () => {
    const r = await pool.query<{ conname: string; convalidated: boolean }>(
      "SELECT conname, convalidated FROM pg_constraint WHERE contype = 'f' AND conname LIKE '%\\_org\\_fk'",
    );
    expect(r.rows.length).toBe(ORG_KEYS.length);
    expect(r.rows.every((x) => x.convalidated)).toBe(true);
  });

  it("chaque lien entre deux tables de restaurant a sa clé, ou une raison écrite (C12-007)", async () => {
    const r = await pool.query<{ lien: string }>(`
      SELECT k.conrelid::regclass || '.' || a.attname AS lien
      FROM pg_constraint k JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = k.conkey[1]
      WHERE k.contype = 'f' AND array_length(k.conkey, 1) = 1
        AND EXISTS (SELECT 1 FROM pg_attribute o WHERE o.attrelid = k.conrelid AND o.attname = 'organization_id' AND a.attname <> 'organization_id')
        AND EXISTS (SELECT 1 FROM pg_attribute o WHERE o.attrelid = k.confrelid AND o.attname = 'organization_id')
        AND NOT EXISTS (SELECT 1 FROM pg_constraint z WHERE z.contype = 'f' AND z.conrelid = k.conrelid
          AND z.confrelid = k.confrelid AND array_length(z.conkey, 1) > 1 AND k.conkey[1] = ANY (z.conkey))
      ORDER BY 1`);
    expect(r.rows.map((x) => x.lien)).toEqual(Object.keys(ORG_KEYS_EXEMPT).sort());
  });

  it("aucune clé ne bloque une suppression quand la clé simple vide la colonne (C12-013)", async () => {
    expect((await pool.query(ORG_KEYS_BLOQUANTES)).rows).toEqual([]);
  });

  it("base restaurée, clés recréées dans un autre ordre : effacer le parent vide le lien, jamais le restaurant", async () => {
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      // Tables d'essai : la clé composée est créée AVANT la clé simple, comme après pg_restore.
      await c.query(
        `CREATE TEMP TABLE p (id int PRIMARY KEY, organization_id int NOT NULL, UNIQUE (id, organization_id))`,
      );
      await c.query(`CREATE TEMP TABLE e (organization_id int NOT NULL, p_id int,
        CONSTRAINT e_p_id_org_fk FOREIGN KEY (organization_id, p_id) REFERENCES p (organization_id, id) ON DELETE SET NULL (p_id),
        CONSTRAINT e_p_id_fk FOREIGN KEY (p_id) REFERENCES p (id) ON DELETE SET NULL)`);
      await c.query("INSERT INTO p VALUES (1, 7); INSERT INTO e VALUES (7, 1); DELETE FROM p");
      expect((await c.query("SELECT * FROM e")).rows).toEqual([{ organization_id: 7, p_id: null }]);
    } finally {
      await c.query("ROLLBACK");
      c.release();
    }
    // Même règle sur les vraies clés, celle que le contre-audit a vue bloquer l'effacement d'un client.
    const def = await pool.query<{ d: string }>(
      "SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conname = 'reservations_service_id_org_fk'",
    );
    expect(def.rows[0]!.d).toContain("ON DELETE SET NULL (service_id)");
  });

  it("un shift du restaurant B ne peut pas citer un établissement du restaurant A", async () => {
    const empB = (
      await createEmployee(B.ctx, {
        establishmentId: estB,
        team: "Salle",
        firstName: "Bo",
        birthName: "Fictif",
        contract: {
          kind: "cdi",
          startDate: "2026-01-05",
          position: "Serveur",
          weeklyHours: "35",
          hourlyRateGross: "13",
        },
      })
    ).id;
    expect(await refusedBy(shift(B.org.id, estA, empB))).toBe("shifts_establishment_id_org_fk");
    expect(await refusedBy(shift(B.org.id, estB, empB))).toBeNull();
  });

  it("un shift du restaurant B ne peut pas viser un salarié du restaurant A", async () => {
    expect(await refusedBy(shift(B.org.id, estB, empA))).toBe("shifts_employee_id_org_fk");
    // Le même shift dans le restaurant A passe.
    expect(await refusedBy(shift(A.org.id, estA, empA))).toBeNull();
  });

  it("une commande du restaurant B ne peut pas viser un fournisseur du restaurant A", async () => {
    expect(await refusedBy(order(B.org.id, estB, supA))).toBe("purchase_orders_supplier_id_org_fk");
    expect(await refusedBy(order(A.org.id, estA, supA))).toBeNull();
  });

  it("supprimer un salarié garde le comportement d'avant (cascade sur ses shifts)", async () => {
    await db.delete(schema.employees).where(eq(schema.employees.id, empA));
    const left = await pool.query("SELECT count(*)::int AS n FROM shifts WHERE employee_id = $1", [empA]);
    expect(left.rows[0].n).toBe(0);
  });
});
