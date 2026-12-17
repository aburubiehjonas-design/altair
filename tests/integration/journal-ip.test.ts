import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { runRetention } from "@/lib/services/compliance/retention";
import { makeTenant, resetTestDatabase } from "./helpers";

// v0.498 : adresse IP du journal « qui a fait quoi » effacée après 1 an (choix du porteur du 16/12/2026), journal toujours vérifiable.
let A: Awaited<ReturnType<typeof makeTenant>>;
const DAY = 86_400_000;
const L = schema.auditLog;

async function add(action: string, ageDays: number, ip: string | null) {
  const [r] = await db
    .insert(L)
    .values({
      organizationId: A.org.id,
      userId: A.userId,
      action,
      entityType: "test",
      entityId: action,
      after: { n: 1 },
      ip,
      userAgent: "Navigateur-Test/1.0",
      createdAt: new Date(Date.now() - ageDays * DAY),
    })
    .returning({ id: L.id });
  return r!.id;
}
const row = async (id: string) => (await db.select().from(L).where(eq(L.id, id)))[0]!;
/** Message de PostgreSQL (drizzle l'enveloppe dans « Failed query »). */
const refused = async (p: Promise<unknown>) => {
  try {
    await p;
    return "accepté";
  } catch (e) {
    const x = e as { cause?: { message?: string }; message: string };
    return x.cause?.message ?? x.message;
  }
};
const verify = async () =>
  (await db.execute<{ reason: string }>(sql`SELECT reason FROM altair_audit_verify(${A.org.id})`)).rows;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Journal IP");
});
afterAll(async () => {
  await pool.end();
});

describe("adresse IP du journal effacée après 1 an", () => {
  let old: string, recent: string;

  it("la passe de nuit efface l'IP des lignes de plus d'un an, et seulement elle", async () => {
    old = await add("test.ancien", 400, "203.0.113.9");
    recent = await add("test.recent", 300, "198.51.100.4");
    const before = await row(old);
    const out = await runRetention(new Date(), { force: true });
    expect(out.auditIps).toBeGreaterThanOrEqual(1);
    const a = await row(old);
    expect(a.ip).toBeNull();
    expect(a.ipErasedAt).not.toBeNull();
    expect(a.contentHash).toMatch(/^[0-9a-f]{64}$/);
    expect({ ...a, ip: null, ipErasedAt: null, contentHash: null }).toEqual({
      ...before,
      ip: null,
      ipErasedAt: null,
      contentHash: null,
    });
    expect((await row(recent)).ip).toBe("198.51.100.4");
  });

  it("le journal reste intact à la vérification, et une nouvelle ligne s'enchaîne normalement", async () => {
    await add("test.apres", 0, "192.0.2.1");
    expect(await verify()).toEqual([]);
  });

  it("toute autre modification reste refusée, même avec le réglage d'effacement", async () => {
    expect(await refused(db.execute(sql`UPDATE audit_log SET action = 'x' WHERE id = ${old}`))).toMatch(/ajout seul/);
    expect(
      await refused(
        db.transaction(async (tx) => {
          await tx.execute(sql`SELECT set_config('altair.audit_ip_erase', 'on', true)`);
          await tx.execute(
            sql`UPDATE audit_log SET ip = NULL, ip_erased_at = now(), content_hash = 'faux' WHERE id = ${recent}`,
          );
        }),
      ),
    ).toMatch(/ajout seul/);
    expect(await refused(db.execute(sql`DELETE FROM audit_log WHERE id = ${old}`))).toMatch(/ajout seul/);
    expect((await row(recent)).ip).toBe("198.51.100.4");
  });

  it("une ligne effacée modifiée en contournant la garde est détectée", async () => {
    await db.transaction(async (tx) => {
      await tx.execute(sql`ALTER TABLE audit_log DISABLE TRIGGER audit_log_append_only`);
      await tx.execute(sql`UPDATE audit_log SET after = '{"n":2}'::jsonb WHERE id = ${old}`);
      await tx.execute(sql`ALTER TABLE audit_log ENABLE TRIGGER audit_log_append_only`);
    });
    expect((await verify())[0]?.reason).toBe("contenu modifié");
  });
});
