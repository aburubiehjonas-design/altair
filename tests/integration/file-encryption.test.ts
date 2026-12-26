import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { readEmployeeFile, uploadEmployeeFile } from "@/lib/services/team/employee-fichiers";
import { sealLegacyEmployeeFiles, sealLegacySignaturePdfs } from "@/lib/services/team/file-encryption";
import { isSealedFile, openFileData } from "@/lib/team/file-crypt";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Audit 60 métiers A-06 (v0.558) : pièces d'identité et de santé chiffrées dans la base, relues en clair. Données fictives. */
let A: Awaited<ReturnType<typeof makeTenant>>;
let emp: string;
let estId: string;
// PDF minimal reconnu par le contrôle de type, avec un texte lisible à ne jamais retrouver en base.
const PDF = new Uint8Array(Buffer.from("%PDF-1.4\nPASSEPORT-FICTIF-123456\n%%EOF"));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Chiffre");
  const co = await createCompany(A.ctx, { legalName: "Chiffre SAS" });
  const est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Chiffre" })).id;
  estId = est;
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
      bytes: new Uint8Array(Buffer.from("%PDF-1.4\nBULLETIN-FICTIF-2026\n%%EOF")),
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
    expect((await raw(bulId)).toString("latin1")).not.toContain("BULLETIN-FICTIF");
    expect(Buffer.from((await readEmployeeFile(A.ctx, bulId)).data).toString("latin1")).toContain("BULLETIN-FICTIF");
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

  it("contrat envoyé en signature avant v0.597 : rechiffré, relevé d'heures laissé tel quel (RHP-04)", async () => {
    const base = {
      organizationId: A.ctx.organizationId,
      establishmentId: estId,
      employeeId: emp,
      title: "Contrat",
      fileName: "contrat.pdf",
      documentPdf: Buffer.from(PDF),
      documentSha256: "x",
      signerEmail: "ines@exemple.invalid",
      employerName: "Chiffre SAS",
      expiresAt: new Date(Date.now() + 86_400_000),
      createdBy: A.userId,
    };
    const [c] = await db
      .insert(schema.signatureRequests)
      .values({ ...base, kind: "contrat", tokenHash: "t1" })
      .returning({ id: schema.signatureRequests.id });
    const [r] = await db
      .insert(schema.signatureRequests)
      .values({ ...base, kind: "releve_heures", tokenHash: "t2" })
      .returning({ id: schema.signatureRequests.id });
    // Toutes les pièces sont chiffrées depuis N-06 (v0.593) : contrat comme relevé d'heures.
    expect(await sealLegacySignaturePdfs()).toBe(2);
    expect(await sealLegacySignaturePdfs()).toBe(0);
    const pdfOf = async (id: string) =>
      (
        await db
          .select({ d: schema.signatureRequests.documentPdf })
          .from(schema.signatureRequests)
          .where(eq(schema.signatureRequests.id, id))
      )[0]!.d;
    expect(isSealedFile(await pdfOf(c!.id))).toBe(true);
    expect(openFileData(await pdfOf(c!.id))).toEqual(Buffer.from(PDF));
    expect(isSealedFile(await pdfOf(r!.id))).toBe(true);
  });
});
