import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openFileData } from "@/lib/team/file-crypt";
import { and, eq } from "drizzle-orm";
import { PDFDocument } from "pdf-lib";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { addContract, recordDpae } from "@/lib/services/team/team-contrats";
import { createEmployee, updateEmployee } from "@/lib/services/team/team";
import { dpaeVue } from "@/lib/team/dpae";
import { updateEmployer, employeeDossier } from "@/lib/services/team/hr-documents";
import { DpaeError, attachDpaeReceipt, declareDpae, dpaeOverview } from "@/lib/services/team/dpae";
import { listEmployeeFiles } from "@/lib/services/team/employee-fichiers";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";
import { aLaDate } from "../aides/horloge";

aLaDate("2026-12-28T11:00:00Z");

// Données fictives uniquement. Rien n'est envoyé à l'URSSAF.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, emp: string, contractId: string;
const as = (role: AccessContext["role"]): AccessContext => ({ ...A.ctx, role });
const pdfOk = async (b: Uint8Array) => (await PDFDocument.load(b)).getPageCount();

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Dpae");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Dpae Restauration SAS", legalForm: "SAS", siren: "123456782" });
  est = (
    await createEstablishment(A.ctx, {
      companyId: co.id,
      name: "Dpae Paris",
      addressLine: "1 rue Exemple",
      postalCode: "75000",
      city: "Paris",
    })
  ).id;
  await updateEmployer(A.ctx, est, {
    representativeName: "Alex Exemple",
    siret: "123 456 789 00007",
    addressLine: "1 rue Exemple",
    postalCode: "75000",
    city: "Paris",
  });
  emp = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      gender: "F",
      firstName: "Léa",
      birthName: "Fictive",
      birthDate: "1995-03-01",
      birthPlace: "Lyon",
      contract: {
        kind: "cdi",
        startDate: "2026-12-07",
        trialEndDate: "2027-02-06",
        position: "Serveuse",
        weeklyHours: "35",
        hourlyRateGross: "12,5",
      },
    })
  ).id;
  const [c] = await db.select().from(schema.employeeContracts).where(eq(schema.employeeContracts.employeeId, emp));
  contractId = c!.id;
});
afterAll(async () => {
  await pool.end();
});

describe("DPAE en un clic", () => {
  it("liste ce qui manque et refuse de préparer une DPAE incomplète", async () => {
    const o = await dpaeOverview(A.ctx, contractId);
    expect(o.transport.mode).toBe("preparation");
    expect(o.blocking.join("|")).toMatch(/Code APE/);
    expect(o.blocking.join("|")).toMatch(/santé au travail/);
    expect(o.blocking.join("|")).toMatch(/Département de naissance/);
    await expect(declareDpae(A.ctx, contractId, { hireTime: "09:30" })).rejects.toThrow(DpaeError);
  });

  it("une fois la fiche complétée : un clic prépare la DPAE et la range dans le dossier, sans envoi", async () => {
    await updateEmployer(A.ctx, est, {
      representativeName: "Alex Exemple",
      siret: "123 456 789 00007",
      apeCode: "56.10A",
      occupationalHealth: "Service de santé Exemple",
      addressLine: "1 rue Exemple",
      postalCode: "75000",
      city: "Paris",
    });
    await updateEmployee(A.ctx, emp, {
      establishmentId: est,
      team: "Salle",
      gender: "F",
      firstName: "Léa",
      birthName: "Fictive",
      birthDate: "1995-03-01",
      birthPlace: "Lyon",
      birthDepartment: "69",
    });
    await expect(declareDpae(as("chef"), contractId, { hireTime: "09:30" })).rejects.toThrow(PermissionDeniedError);
    await expect(declareDpae(B.ctx, contractId, { hireTime: "09:30" })).rejects.toThrow();
    await expect(declareDpae(A.ctx, contractId, { hireTime: "25:00" })).rejects.toThrow(/Heure/);
    const r = await declareDpae(A.ctx, contractId, { hireTime: "09:30" });
    expect(r.transport.mode).toBe("preparation");
    const [c] = await db.select().from(schema.employeeContracts).where(eq(schema.employeeContracts.id, contractId));
    expect(c!.hireTime).toBe("09:30");
    expect(c!.dpaeStatus).toBeNull();
    const files = await listEmployeeFiles(A.ctx, emp);
    const prepared = files.find((f) => f.id === r.fileId)!;
    expect(prepared).toMatchObject({ category: "dpae_preparee", visibleToEmployee: false, mime: "application/pdf" });
    const [row] = await db
      .select({ data: schema.employeeFiles.data })
      .from(schema.employeeFiles)
      .where(eq(schema.employeeFiles.id, r.fileId));
    // Pièce chiffrée dans la base (audit sécurité N-06) : relue en clair.
    expect(await pdfOk(new Uint8Array(openFileData(row!.data)))).toBeGreaterThan(0);
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "dpae.prepare")));
    expect(audit[0]!.after).toMatchObject({ sentToUrssaf: false });
    const d = await employeeDossier(A.ctx, emp);
    expect(d.items.find((i) => i.code === "dpae")!.status).toBe("alerte");
    expect((await dpaeOverview(A.ctx, contractId)).prepared?.id).toBe(r.fileId);
  });

  it("l'accusé déposé est rangé dans le dossier et la DPAE passe à « enregistrée »", async () => {
    const pdf = await PDFDocument.create();
    pdf.addPage();
    const bytes = await pdf.save();
    await expect(
      attachDpaeReceipt(A.ctx, contractId, { fileName: "ar.pdf", bytes, declaredOn: "2199-01-01" }),
    ).rejects.toThrow(DpaeError);
    const r = await attachDpaeReceipt(A.ctx, contractId, { fileName: "ar.pdf", bytes, reference: "AR-TEST-1" });
    const [c] = await db.select().from(schema.employeeContracts).where(eq(schema.employeeContracts.id, contractId));
    expect(c!).toMatchObject({ dpaeStatus: "enregistree", dpaeReference: "AR-TEST-1" });
    expect(c!.dpaeDeclaredOn).not.toBeNull();
    // C02-144 : une page ouverte avant l'accusé ne l'efface plus ; relue, elle corrige.
    const vide = dpaeVue({ dpaeStatus: null, dpaeDeclaredOn: null, dpaeReference: null, dpaeNote: null });
    await expect(recordDpae(A.ctx, contractId, { status: null, vue: vide })).rejects.toThrow(/a changé depuis/);
    const relue = { status: "enregistree", declaredOn: c!.dpaeDeclaredOn, reference: "AR-TEST-1", vue: dpaeVue(c!) };
    expect((await recordDpae(A.ctx, contractId, relue)).dpaeReference).toBe("AR-TEST-1");
    const f = (await listEmployeeFiles(A.ctx, emp)).find((x) => x.id === r.fileId)!;
    expect(f.category).toBe("dpae");
    const d = await employeeDossier(A.ctx, emp);
    expect(d.items.find((i) => i.code === "dpae")!.status).toBe("ok");
    expect((await dpaeOverview(A.ctx, contractId)).receipt?.id).toBe(r.fileId);
  });

  it("un avenant ou un stage n'a pas de DPAE", async () => {
    const av = await addContract(A.ctx, emp, {
      kind: "cdi",
      startDate: "2027-03-01",
      position: "Cheffe de rang",
      weeklyHours: "35",
      hourlyRateGross: "13",
      amendsId: contractId,
    });
    await expect(dpaeOverview(A.ctx, av.id)).rejects.toThrow(/contrat initial/);
    const st = (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Salle",
        firstName: "Sam",
        birthName: "Stagiaire",
        contract: { kind: "stage", startDate: "2026-12-07", endDate: "2027-01-07", position: "Stagiaire" },
      })
    ).id;
    const [sc] = await db.select().from(schema.employeeContracts).where(eq(schema.employeeContracts.employeeId, st));
    expect((await dpaeOverview(A.ctx, sc!.id)).notApplicable).toMatch(/stagiaire/);
    await expect(declareDpae(A.ctx, sc!.id, { hireTime: "09:00" })).rejects.toThrow(/stagiaire/);
  });
});
