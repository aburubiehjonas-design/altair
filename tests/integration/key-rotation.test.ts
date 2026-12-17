import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { open, seal } from "@/lib/auth/secret-box";
import { resealAll } from "@/lib/auth/secret-rotate";
import { makeTenant, resetTestDatabase } from "./helpers";

// SEC-010 : changement de clé de chiffrement, tous les secrets rechiffrés en une passe idempotente.
let A: Awaited<ReturnType<typeof makeTenant>>;
const saved = { k: process.env.ALTAIR_ENCRYPTION_KEY, o: process.env.ALTAIR_ENCRYPTION_KEYS_OLD };
const OLD = "c".repeat(64),
  NEW = "d".repeat(64);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Rotation");
});
afterAll(async () => {
  process.env.ALTAIR_ENCRYPTION_KEY = saved.k;
  process.env.ALTAIR_ENCRYPTION_KEYS_OLD = saved.o;
  await pool.end();
});

describe("rotation de la clé de chiffrement (SEC-010)", () => {
  it("rechiffre chaque colonne *_enc avec la nouvelle clé, puis l'ancienne peut être retirée", async () => {
    process.env.ALTAIR_ENCRYPTION_KEY = OLD;
    process.env.ALTAIR_ENCRYPTION_KEYS_OLD = "";
    await db
      .update(schema.users)
      .set({ totpSecretEnc: seal("JBSWY3DPEHPK3PXP") })
      .where(eq(schema.users.id, A.ctx.userId));
    process.env.ALTAIR_ENCRYPTION_KEY = NEW;
    process.env.ALTAIR_ENCRYPTION_KEYS_OLD = OLD;
    const dry = await resealAll(pool, { dryRun: true });
    expect(dry.columns).toContain("users.totp_secret_enc");
    expect(dry.resealed).toBeGreaterThanOrEqual(1);
    const r = await resealAll(pool);
    expect(r.failed).toEqual([]);
    expect((await resealAll(pool)).resealed).toBe(0); // idempotent
    process.env.ALTAIR_ENCRYPTION_KEYS_OLD = "";
    const [u] = await db.select().from(schema.users).where(eq(schema.users.id, A.ctx.userId));
    expect(open(u!.totpSecretEnc!)).toBe("JBSWY3DPEHPK3PXP");
  });
});
