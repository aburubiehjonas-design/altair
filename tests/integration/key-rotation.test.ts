import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { open, seal } from "@/lib/auth/secret-box";
import { resealAll } from "@/lib/auth/secret-rotate";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { readEmployeeFile, uploadEmployeeFile } from "@/lib/services/team/employee-space";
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

  it("rechiffre aussi les pièces des salariés (audit sécurité N-06)", async () => {
    process.env.ALTAIR_ENCRYPTION_KEY = OLD;
    process.env.ALTAIR_ENCRYPTION_KEYS_OLD = "";
    const co = await createCompany(A.ctx, { legalName: "Rotation SAS" });
    const est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Rotation" })).id;
    const emp = (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Salle",
        firstName: "Rémi",
        birthName: "Exemple",
        contract: {
          kind: "cdi",
          startDate: "2026-01-01",
          position: "Serveur",
          weeklyHours: "35",
          hourlyRateGross: "13",
        },
      })
    ).id;
    const PDF = new Uint8Array(Buffer.from("%PDF-1.4\nCONTRAT-FICTIF\n%%EOF"));
    const fid = await uploadEmployeeFile(A.ctx, emp, { category: "autre", fileName: "c.pdf", bytes: PDF });
    process.env.ALTAIR_ENCRYPTION_KEY = NEW;
    process.env.ALTAIR_ENCRYPTION_KEYS_OLD = OLD;
    const r = await resealAll(pool);
    expect(r.columns).toContain("employee_files.data");
    expect(r.failed).toEqual([]);
    expect(r.resealed).toBeGreaterThanOrEqual(1);
    process.env.ALTAIR_ENCRYPTION_KEYS_OLD = "";
    expect(Buffer.from((await readEmployeeFile(A.ctx, fid)).data)).toEqual(Buffer.from(PDF));
  });
});
