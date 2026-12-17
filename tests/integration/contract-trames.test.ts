import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { strFromU8, unzipSync, zipSync } from "fflate";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import {
  availableDocuments,
  generateContractDocx,
  generateHrDocument,
  updateEmployer,
} from "@/lib/services/team/hr-documents";
import { builtInTrames, deleteTrame, listTrames, uploadTrames } from "@/lib/services/team/contract-trames";
import { trameBlocks } from "@/lib/team/contract-trames";
import { HCR_POSITIONS } from "@/lib/team/hr";
import type { ContractData, Employer, Person } from "@/lib/team/documents";
import { PlatformAccessError } from "@/lib/services/platform/platform";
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
  await updateEmployer(A.ctx, est, {
    representativeName: "Alex Exemple",
    representativeTitle: "Président",
    representativeCivility: "Monsieur",
    siret: "123 456 789 00007",
    addressLine: "1 rue Exemple",
    postalCode: "75000",
    city: "Paris",
    urssaf: "URSSAF Île-de-France",
    urssafNumber: "117000000",
  });
  emp = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      gender: "F",
      firstName: "Lina",
      birthName: "Fictive",
      birthDate: "1985-05-01",
      birthPlace: "Lyon",
      birthCountry: "France",
      nationality: "française",
      addressLine: "4 rue Fictive",
      postalCode: "75000",
      city: "Paris",
      socialSecurity: "285057800608441",
      contract: {
        kind: "cdi",
        startDate: "2027-01-04",
        position: "Responsable hôtesse",
        weeklyHours: "39",
        monthlyGross: "2300",
      },
    })
  ).id;
  [{ id: contractId }] = (await db
    .select({ id: schema.employeeContracts.id })
    .from(schema.employeeContracts)
    .where(eq(schema.employeeContracts.employeeId, emp))) as [{ id: string }];
});
afterAll(async () => {
  await pool.end();
});

const EM: Employer = {
  companyName: "SAS Exemple",
  legalForm: "SAS",
  siren: "123456789",
  siret: null,
  apeCode: null,
  establishmentName: "Bistrot Test",
  address: "1 rue de Test, 75001 Paris",
  city: "Paris",
  representativeName: "Alex Martin",
  representativeTitle: null,
  representativeCivility: null,
  rcsCity: null,
  urssafNumber: "117000000",
  mobilityArea: null,
  urssaf: "URSSAF Île-de-France",
  pensionFund: null,
  healthInsurer: null,
  welfareFund: null,
  occupationalHealth: null,
};
const PERSON: Person = {
  gender: "M",
  firstName: "Hugo",
  lastName: "Exemple",
  birthName: "Exemple",
  birthDate: "1990-01-02",
  birthPlace: "Lyon",
  birthCountry: "France",
  nationality: "française",
  address: "2 rue Exemple, 75002 Paris",
  workPermitType: null,
  workPermitNumber: null,
  workPermitExpiry: null,
  socialSecurity: "1 90 01 69 123 456 78",
};
const CONTRACT: ContractData = {
  id: "c",
  kind: "cdi",
  startDate: "2027-01-04",
  endDate: null,
  trialEndDate: null,
  position: "",
  level: null,
  step: null,
  category: "employe",
  weeklyHours: "39",
  hourlyRateGross: null,
  monthlyGross: "2300.00",
  cddReason: null,
  replacedPerson: null,
  mealBenefit: null,
};

const pdfText = async (bytes: Uint8Array) => {
  const { getDocumentProxy, extractText } = await import("unpdf");
  return (await extractText(await getDocumentProxy(new Uint8Array(bytes)), { mergePages: true })).text;
};

describe("trames de contrats de l'avocat (v0.268)", () => {
  it("dépôt réservé au super-administrateur (pôles retirés, v0.525)", async () => {
    await expect(uploadTrames(A.ctx.userId, [{ name: "t.docx", bytes: trame() }])).rejects.toThrow(PlatformAccessError);
    await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, A.ctx.userId));
    const r = await uploadTrames(A.ctx.userId, [
      {
        name: "lot.zip",
        bytes: zipSync({
          "trames/14_CDI-Chef_hotesse-42H.docx": trame(),
          "trames/~$brouillon.docx": trame(),
          "notes.txt": new Uint8Array([1]),
        }),
      },
    ]);
    expect(r.rejected).toEqual([]);
    expect(r.saved).toEqual([
      {
        position: "Responsable hôtesse",
        fileName: "14_CDI-Chef_hotesse-42H.docx",
        note: "intitulé de la trame « Chef Hôtesse », le contrat écrira « Responsable hôtesse »",
      },
    ]);
    const rows = await listTrames(A.ctx.userId);
    expect(rows).toHaveLength(21);
    expect(rows.every((r) => r.builtIn)).toBe(true);
    expect(rows.find((x) => x.position === "Responsable hôtesse")?.trame?.trameTitle).toBe("Chef Hôtesse");
    const bad = await uploadTrames(A.ctx.userId, [{ name: "x.docx", bytes: new Uint8Array([1, 2, 3]) }]);
    expect(bad.rejected[0]).toMatchObject({ fileName: "x.docx" });
    const logs = await db
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.action, "platform.contract_trame_upload"));
    expect(logs).toHaveLength(1);
  });

  it("le CDI du poste est rempli depuis la trame : PDF à signer et Word", async () => {
    const doc = (await availableDocuments(A.ctx, emp)).find((d) => d.kind === "contrat")!;
    expect(doc).toMatchObject({ docx: true, missing: [], blocked: null });
    expect(doc.detail).toContain("trame de l'avocat");
    const text = (await pdfText((await generateHrDocument(A.ctx, emp, "contrat", contractId)).bytes)).replace(
      /\s+/g,
      " ",
    );
    expect(text).toContain(
      "FICTIVE Lina est embauché en qualité de Responsable hôtesse dans la catégorie : Employé – Niveau II – Échelon 2.",
    );
    expect(text).toContain("fixée à 39 heures, soit 169 heures par mois");
    expect(text).toContain("2 85 05 78 006 084 41");
    const { bytes, fileName } = await generateContractDocx(A.ctx, emp, contractId);
    expect(fileName).toMatch(/^contrat-lina-fictive-\d{4}-\d{2}-\d{2}\.docx$/);
    const xml = strFromU8(unzipSync(bytes)["word/document.xml"]!);
    expect(xml).toContain("Trames Restauration SAS");
    expect(xml).not.toContain("FF0000");
  });

  it("trame déposée retirée : la trame intégrée de l'avocat reprend", async () => {
    await deleteTrame(A.ctx.userId, "Responsable hôtesse");
    const doc = (await availableDocuments(A.ctx, emp)).find((d) => d.kind === "contrat")!;
    expect(doc).toMatchObject({ docx: true, missing: [] });
    const xml = strFromU8(unzipSync((await generateContractDocx(A.ctx, emp, contractId)).bytes)["word/document.xml"]!);
    expect(xml).not.toContain("FF0000");
    expect(xml).not.toContain("Combo");
    expect(xml).toContain("Responsable hôtesse");
  });

  it("les 21 trames intégrées couvrent les 21 postes et se remplissent sans zone inconnue", () => {
    const base = builtInTrames();
    expect([...base.keys()].sort()).toEqual(HCR_POSITIONS.map((p) => p.label).sort());
    for (const [position, t] of base) {
      const hcr = HCR_POSITIONS.find((p) => p.label === position)!;
      const blocks = trameBlocks(t.bytes, {
        employer: EM,
        person: PERSON,
        contract: { ...CONTRACT, position, level: hcr.level, step: hcr.step, category: hcr.category },
        today: "2026-12-08",
        trameTitle: t.trameTitle,
      });
      const text = blocks.map((b) => ("text" in b ? b.text : b.kind === "list" ? b.items.join(" ") : "")).join(" ");
      expect(text, position).not.toMatch(/\[|NOM Prénom|Combo|JBG|à définir/);
      expect(text, position).toContain(`en qualité de ${position} dans la catégorie`);
    }
  });
});
