import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { writeAudit } from "@/lib/services/core/audit";
import { verifyAuditChain } from "@/lib/services/core/audit-chain";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

// TRA-001 / TRA-002 : journal chaîné, registres protégés contre TRUNCATE, journaux de téléchargement en ajout seul.
let A: Awaited<ReturnType<typeof makeTenant>>;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Registres");
});
afterAll(async () => {
  await pool.end();
});

const chain = () =>
  db.select().from(schema.auditLog).where(eq(schema.auditLog.chainKey, A.org.id)).orderBy(schema.auditLog.chainSeq);
/** Drizzle enveloppe l'erreur PostgreSQL : on lit le message d'origine. */
async function rejects(p: Promise<unknown>, re: RegExp) {
  const e = await p.then(
    () => null,
    (x: unknown) => x as { message: string; cause?: { message?: string } },
  );
  expect(e, `doit être refusé (${re})`).not.toBeNull();
  expect(`${e!.message} ${e!.cause?.message ?? ""}`).toMatch(re);
}
const verify = async (k: string) =>
  (await pool.query<{ chain_seq: string; reason: string }>("SELECT * FROM altair_audit_verify($1)", [k])).rows;

/** Exécute `body` dans une transaction toujours annulée (les manipulations « pirates » ne laissent aucune trace). */
async function inRolledBack<T>(
  body: (q: (text: string, values?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>) => Promise<T>,
): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    return await body((text, values) => c.query(text, values as unknown[]));
  } finally {
    await c.query("ROLLBACK");
    c.release();
  }
}

describe("journal d'audit chaîné (TRA-001)", () => {
  it("chaque ligne porte l'empreinte de la précédente, séquence continue même en écritures simultanées", async () => {
    await Promise.all(
      Array.from({ length: 25 }, (_, i) =>
        db.transaction((tx) =>
          writeAudit(tx, {
            organizationId: A.ctx.organizationId,
            userId: A.ctx.userId,
            action: "test.chain",
            entityType: "test",
            entityId: String(i),
            after: { i },
          }),
        ),
      ),
    );
    const rows = await chain();
    expect(rows.length).toBeGreaterThanOrEqual(25);
    rows.forEach((r, i) => {
      expect(r.chainSeq).toBe(i + 1);
      expect(r.prevHash).toBe(i === 0 ? "origine" : rows[i - 1]!.rowHash);
      expect(r.rowHash).toMatch(/^[0-9a-f]{64}$/);
    });
    expect(await verify(A.org.id)).toEqual([]);
  });

  it("une ligne modifiée ou supprimée en contournant les gardes est détectée", async () => {
    const rows = await chain();
    const target = rows[3]!;
    const changed = await inRolledBack(async (q) => {
      await q("ALTER TABLE audit_log DISABLE TRIGGER audit_log_append_only");
      await q("UPDATE audit_log SET after = '{\"i\": 999}'::jsonb WHERE id = $1", [target.id]);
      return (await q("SELECT * FROM altair_audit_verify($1)", [A.org.id])).rows;
    });
    expect(changed).toMatchObject([{ id: target.id, reason: "contenu modifié" }]);
    const removed = await inRolledBack(async (q) => {
      await q("ALTER TABLE audit_log DISABLE TRIGGER audit_log_append_only");
      await q("DELETE FROM audit_log WHERE id = $1", [target.id]);
      return (await q("SELECT * FROM altair_audit_verify($1)", [A.org.id])).rows;
    });
    expect(removed[0]).toMatchObject({ reason: "ligne manquante" });
    // Ligne glissée sans chaînage (déclencheur coupé) : signalée.
    const unchained = await inRolledBack(async (q) => {
      await q("ALTER TABLE audit_log DISABLE TRIGGER audit_log_chain");
      await q("INSERT INTO audit_log (organization_id, action, entity_type) VALUES ($1, 'pirate', 'test')", [A.org.id]);
      return (await q("SELECT * FROM altair_audit_verify($1)", [A.org.id])).rows;
    });
    expect(unchained).toMatchObject([{ reason: "ligne non chaînée" }]);
    expect(await verify(A.org.id)).toEqual([]);
  });

  it("modification et suppression toujours refusées, TRUNCATE aussi", async () => {
    const [r] = await chain();
    await rejects(db.update(schema.auditLog).set({ action: "x" }).where(eq(schema.auditLog.id, r!.id)), /ajout seul/);
    await rejects(db.delete(schema.auditLog).where(eq(schema.auditLog.id, r!.id)), /ajout seul/);
    await rejects(db.execute(sql`TRUNCATE audit_log`), /TRUNCATE interdit/);
    // Les colonnes de chaînage ne viennent jamais de l'application : le déclencheur les recalcule.
    await db.insert(schema.auditLog).values({
      organizationId: A.ctx.organizationId,
      action: "test.forge",
      entityType: "test",
      chainSeq: 1,
      prevHash: "faux",
      rowHash: "faux",
    });
    const last = (await chain()).at(-1)!;
    expect(last.action).toBe("test.forge");
    expect(last.prevHash).not.toBe("faux");
    expect(await verify(A.org.id)).toEqual([]);
  });
});

describe("vérification depuis l'application", () => {
  it("droit « audit.view », chaîne intègre, aucune écriture", async () => {
    const before = (await chain()).length;
    expect(await verifyAuditChain(A.ctx)).toMatchObject({
      ok: true,
      lines: before,
      broken: null,
      last: { seq: before, hash: expect.stringMatching(/^[0-9a-f]{16}$/) },
    });
    expect((await chain()).length).toBe(before);
    await expect(verifyAuditChain({ ...A.ctx, role: "staff" })).rejects.toBeInstanceOf(PermissionDeniedError);
  });
});

describe("registres protégés contre le vidage (TRA-001) et journaux en ajout seul (TRA-002)", () => {
  it("TRUNCATE refusé sur les registres HACCP, ventes, pointages", async () => {
    for (const t of [
      "sales_entries",
      "temperature_readings",
      "clock_events",
      "haccp_corrective_actions",
      "file_downloads",
      "sensitive_views",
    ]) {
      await rejects(db.execute(sql.raw(`TRUNCATE ${t} CASCADE`)), /TRUNCATE interdit/);
    }
  });

  it("téléchargements et consultations sensibles : ni modification ni suppression", async () => {
    const [d] = await db
      .insert(schema.fileDownloads)
      .values({
        organizationId: A.ctx.organizationId,
        userId: A.ctx.userId,
        source: "data_export",
        fileName: "x.pdf",
        disposition: "attachment",
      })
      .returning();
    await rejects(
      db.update(schema.fileDownloads).set({ fileName: "y.pdf" }).where(eq(schema.fileDownloads.id, d!.id)),
      /ajout seul/,
    );
    await rejects(db.delete(schema.fileDownloads).where(eq(schema.fileDownloads.id, d!.id)), /ajout seul/);
  });
});
