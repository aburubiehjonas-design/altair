import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { open, seal } from "@/lib/auth/secret-box";
import { resealAll } from "@/lib/auth/secret-rotate";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { readEmployeeFile, uploadEmployeeFile } from "@/lib/services/team/employee-fichiers";
import { openFileData, sealFileData } from "@/lib/team/file-crypt";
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

  it("rechiffre les contrats envoyés et signés et une table sans colonne « id » (C13-045)", async () => {
    const q = async <T>(text: string, v: unknown[] = []) => (await pool.query(text, v)).rows as T[];
    const org = A.ctx.organizationId;
    const [emp] = await q<{ id: string; e: string }>(
      `SELECT id, establishment_id AS e FROM employees WHERE organization_id = $1 LIMIT 1`,
      [org],
    );
    process.env.ALTAIR_ENCRYPTION_KEY = OLD;
    process.env.ALTAIR_ENCRYPTION_KEYS_OLD = "";
    const PDF = Buffer.from("%PDF-1.4\nCONTRAT-SIGNE-FICTIF\n%%EOF");
    await q(
      `INSERT INTO signature_requests (organization_id, establishment_id, employee_id, kind, title, file_name, document_pdf,
         signed_pdf, document_sha256, signer_email, employer_name, token_hash, expires_at, created_by)
       VALUES ($1, $2, $3, 'contrat', 'Contrat', 'c.pdf', $4, $5, 'x', 'remi@test.local', 'Rotation SAS', 'h', now(), $6)`,
      [org, emp!.e, emp!.id, sealFileData(PDF), sealFileData(PDF), A.ctx.userId],
    );
    await q(`INSERT INTO whatsapp_settings (establishment_id, organization_id, token_enc) VALUES ($1, $2, $3)`, [
      emp!.e,
      org,
      seal("jeton-fictif"),
    ]);

    process.env.ALTAIR_ENCRYPTION_KEY = NEW;
    process.env.ALTAIR_ENCRYPTION_KEYS_OLD = OLD;
    expect((await resealAll(pool)).failed).toEqual([]);
    expect((await resealAll(pool)).resealed).toBe(0);

    // Ancienne clé retirée : tout se lit encore.
    process.env.ALTAIR_ENCRYPTION_KEYS_OLD = "";
    const [s] = await q<{ d: Buffer; f: Buffer }>(`SELECT document_pdf AS d, signed_pdf AS f FROM signature_requests`);
    expect(openFileData(s!.d)).toEqual(PDF);
    expect(openFileData(s!.f)).toEqual(PDF);
    const [w] = await q<{ t: string }>(`SELECT token_enc AS t FROM whatsapp_settings`);
    expect(open(w!.t)).toBe("jeton-fictif");
  });

  it("n'oublie aucune colonne de fichiers ni aucun secret du schéma (C13-045)", async () => {
    const { rows } = await pool.query<{ k: string }>(
      `SELECT c.table_name || '.' || c.column_name AS k FROM information_schema.columns c
         JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name
        WHERE c.table_schema = 'public' AND t.table_type = 'BASE TABLE'
          AND (c.data_type = 'bytea' OR c.column_name LIKE '%\\_enc')`,
    );
    const { columns } = await resealAll(pool, { dryRun: true });
    expect(rows.map((r) => r.k).filter((k) => !columns.includes(k))).toEqual([]);
  });
});
