import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { strFromU8, unzipSync, zipSync } from "fflate";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/structure";
import { createEmployee } from "@/lib/services/team";
import { availableDocuments, generateContractDocx, generateHrDocument, updateEmployer } from "@/lib/services/hr-documents";
import { deleteTrame, listTrames, uploadTrames } from "@/lib/services/contract-trames";
import { PlatformAccessError } from "@/lib/services/platform";
import { trame } from "../fixtures/trame-docx";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement ; la trame est construite par le test.
let A: Awaited<ReturnType<typeof makeTenant>>;
let emp: string, contractId: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Trames");
  const co = await createCompany(A.ctx, { legalName: "Trames Restauration SAS", legalForm: "SAS" });
  const est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Trames Paris" })).id;
  await updateEmployer(A.ctx, est, { representativeName: "Alex Exemple", representativeTitle: "Président", representativeCivility: "Monsieur", siret: "123 456 789 00007",
    addressLine: "1 rue Exemple", postalCode: "75000", city: "Paris", urssaf: "URSSAF Île-de-France", urssafNumber: "117000000" });
  emp = (await createEmployee(A.ctx, { establishmentId: est, team: "Salle", gender: "F", firstName: "Lina", birthName: "Fictive", birthDate: "1985-05-01",
    birthPlace: "Lyon", birthCountry: "France", nationality: "française", addressLine: "4 rue Fictive", postalCode: "75000", city: "Paris", socialSecurity: "285057800608441",
    contract: { kind: "cdi", startDate: "2027-01-04", position: "Responsable hôtesse", weeklyHours: "39", monthlyGross: "2300" } })).id;
  [{ id: contractId }] = await db.select({ id: schema.employeeContracts.id }).from(schema.employeeContracts).where(eq(schema.employeeContracts.employeeId, emp)) as [{ id: string }];
});
afterAll(async () => { await pool.end(); });

const pdfText = async (bytes: Uint8Array) => {
  const { getDocumentProxy, extractText } = await import("unpdf");
  return (await extractText(await getDocumentProxy(new Uint8Array(bytes)), { mergePages: true })).text;
};

describe("trames de contrats de l'avocat (v0.268)", () => {
  it("dépôt réservé au super-administrateur et au pôle RH & Planning", async () => {
    await expect(uploadTrames(A.ctx.userId, [{ name: "t.docx", bytes: trame() }])).rejects.toThrow(PlatformAccessError);
    await db.update(schema.users).set({ platformRh: true }).where(eq(schema.users.id, A.ctx.userId));
    const r = await uploadTrames(A.ctx.userId, [{ name: "lot.zip", bytes: zipSync({ "trames/14_CDI-Chef_hotesse-42H.docx": trame(), "trames/~$brouillon.docx": trame(), "notes.txt": new Uint8Array([1]) }) }]);
    expect(r.rejected).toEqual([]);
    expect(r.saved).toEqual([{ position: "Responsable hôtesse", fileName: "14_CDI-Chef_hotesse-42H.docx", note: "intitulé de la trame « Chef Hôtesse », le contrat écrira « Responsable hôtesse »" }]);
    const rows = await listTrames(A.ctx.userId);
    expect(rows).toHaveLength(21);
    expect(rows.find((x) => x.position === "Responsable hôtesse")?.trame?.trameTitle).toBe("Chef Hôtesse");
    const bad = await uploadTrames(A.ctx.userId, [{ name: "x.docx", bytes: new Uint8Array([1, 2, 3]) }]);
    expect(bad.rejected[0]).toMatchObject({ fileName: "x.docx" });
    const logs = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "platform.contract_trame_upload"));
    expect(logs).toHaveLength(1);
  });

  it("le CDI du poste est rempli depuis la trame : PDF à signer et Word", async () => {
    const doc = (await availableDocuments(A.ctx, emp)).find((d) => d.kind === "contrat")!;
    expect(doc).toMatchObject({ docx: true, missing: [], blocked: null });
    expect(doc.detail).toContain("trame de l'avocat");
    const text = (await pdfText((await generateHrDocument(A.ctx, emp, "contrat", contractId)).bytes)).replace(/\s+/g, " ");
    expect(text).toContain("FICTIVE Lina est embauché en qualité de Responsable hôtesse dans la catégorie : Employé – Niveau II – Échelon 2.");
    expect(text).toContain("fixée à 39 heures, soit 169 heures par mois");
    expect(text).toContain("2 85 05 78 006 084 41");
    const { bytes, fileName } = await generateContractDocx(A.ctx, emp, contractId);
    expect(fileName).toMatch(/^contrat-lina-fictive-\d{4}-\d{2}-\d{2}\.docx$/);
    const xml = strFromU8(unzipSync(bytes)["word/document.xml"]!);
    expect(xml).toContain("Trames Restauration SAS");
    expect(xml).not.toContain("FF0000");
  });

  it("sans trame, le modèle ALTAIR reprend", async () => {
    await deleteTrame(A.ctx.userId, "Responsable hôtesse");
    const doc = (await availableDocuments(A.ctx, emp)).find((d) => d.kind === "contrat")!;
    expect(doc.docx).toBeUndefined();
    await expect(generateContractDocx(A.ctx, emp, contractId)).rejects.toThrow(/Pas de trame/);
  });
});
