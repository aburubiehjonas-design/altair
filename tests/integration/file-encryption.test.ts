import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { readEmployeeFile, uploadEmployeeFile } from "@/lib/services/team/employee-space";
import { sealLegacyEmployeeFiles } from "@/lib/services/team/file-encryption";
import { isSealedFile } from "@/lib/team/file-crypt";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Audit 60 métiers A-06 (v0.558) : pièces d'identité et de santé chiffrées dans la base, relues en clair. Données fictives. */
let A: Awaited<ReturnType<typeof makeTenant>>;
let emp: string;
// PDF minimal reconnu par le contrôle de type, avec un texte lisible à ne jamais retrouver en base.
const PDF = new Uint8Array(Buffer.from("%PDF-1.4\nPASSEPORT-FICTIF-123456\n%%EOF"));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Chiffre");
  const co = await createCompany(A.ctx, { legalName: "Chiffre SAS" });
  const est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Chiffre" })).id;
  emp = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Inès",
      birthName: "Exemple",
      contract: { kind: "cdi", startDate: "2026-01-01", position: "Serveur", weeklyHours: "35", hourlyRateGross: "13" },
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

describe("chiffrement des pièces des salariés", () => {
  it("identité et bulletin chiffrés en base, relus en clair (toutes catégories, N-06)", async () => {
    const id = await uploadEmployeeFile(A.ctx, emp, { category: "identite", fileName: "passeport.pdf", bytes: PDF });
    const bul = await uploadEmployeeFile(A.ctx, emp, {
      category: "bulletin",
      period: "2026-11",
      fileName: "b.pdf",
      bytes: PDF,
    });
    const raw = async (fid: string) =>
      (
        await db
          .select({ d: schema.employeeFiles.data })
          .from(schema.employeeFiles)
          .where(eq(schema.employeeFiles.id, fid))
      )[0]!.d;
    const idId = id,
      bulId = bul;
    expect(isSealedFile(await raw(idId))).toBe(true);
    expect((await raw(idId)).toString("latin1")).not.toContain("PASSEPORT-FICTIF");
    expect(Buffer.from((await readEmployeeFile(A.ctx, idId)).data)).toEqual(Buffer.from(PDF));
    expect(isSealedFile(await raw(bulId))).toBe(true);
    expect(Buffer.from((await readEmployeeFile(A.ctx, bulId)).data)).toEqual(Buffer.from(PDF));
  });

  it("pièce d'avant (en clair) : relue telle quelle, puis chiffrée par le planificateur", async () => {
    const [f] = await db
      .insert(schema.employeeFiles)
      .values({
        organizationId: A.ctx.organizationId,
        employeeId: emp,
        category: "sante",
        title: "Arrêt",
        fileName: "arret.pdf",
        mime: "application/pdf",
        size: PDF.length,
        data: Buffer.from(PDF),
        uploadedBy: A.userId,
      })
      .returning({ id: schema.employeeFiles.id });
    expect(Buffer.from((await readEmployeeFile(A.ctx, f!.id)).data)).toEqual(Buffer.from(PDF));
    expect(await sealLegacyEmployeeFiles()).toBe(1);
    expect(await sealLegacyEmployeeFiles()).toBe(0);
    const [r] = await db
      .select({ d: schema.employeeFiles.data })
      .from(schema.employeeFiles)
      .where(eq(schema.employeeFiles.id, f!.id));
    expect(isSealedFile(r!.d)).toBe(true);
    expect(Buffer.from((await readEmployeeFile(A.ctx, f!.id)).data)).toEqual(Buffer.from(PDF));
  });
});
