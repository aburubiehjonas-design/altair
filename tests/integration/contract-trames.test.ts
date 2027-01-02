import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import {
  availableDocuments,
  generateContractDocx,
  generateHrDocument,
  updateEmployer,
} from "@/lib/services/team/hr-documents";
import { deleteTrame, listTrames, uploadTrames } from "@/lib/services/team/contract-trames";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { trame } from "../fixtures/trame-docx";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement ; la trame est construite par le test.
let A: Awaited<ReturnType<typeof makeTenant>>;
let emp: string, contractId: string, est: string, other: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Trames");
  const co = await createCompany(A.ctx, { legalName: "Trames Restauration SAS", legalForm: "SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Trames Paris" })).id;
  other = (await createEstablishment(A.ctx, { companyId: co.id, name: "Trames Lyon" })).id;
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

const pdfText = async (bytes: Uint8Array) => {
  const { getDocumentProxy, extractText } = await import("../aides/texte-pdf");
  return (await extractText(await getDocumentProxy(new Uint8Array(bytes)), { mergePages: true })).text;
};

describe("trames de contrat de l'établissement (v0.656)", () => {
  it("sans trame déposée : modèle ALTAIR, rien n'est partagé", async () => {
    const rows = await listTrames(A.ctx, est);
    expect(rows).toHaveLength(23);
    expect(rows.every((r) => r.trame === null)).toBe(true);
    const doc = (await availableDocuments(A.ctx, emp)).find((d) => d.kind === "contrat")!;
    expect(doc.docx).toBeFalsy();
    await expect(generateContractDocx(A.ctx, emp, contractId)).rejects.toThrow(/Pas de trame/);
  });

  it("dépôt réservé à qui gère l'équipe, contrôlé fichier par fichier, tracé", async () => {
    await expect(
      uploadTrames({ ...A.ctx, role: "viewer", permissions: null }, est, [{ name: "t.docx", bytes: trame() }]),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    const r = await uploadTrames(A.ctx, est, [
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
        replaced: null,
      },
    ]);
    const rows = await listTrames(A.ctx, est);
    expect(rows.find((x) => x.position === "Responsable hôtesse")?.trame?.trameTitle).toBe("Chef Hôtesse");
    // L'autre établissement de la même société ne la voit pas.
    expect((await listTrames(A.ctx, other)).every((x) => x.trame === null)).toBe(true);
    const bad = await uploadTrames(A.ctx, est, [{ name: "x.docx", bytes: new Uint8Array([1, 2, 3]) }]);
    expect(bad.rejected[0]).toMatchObject({ fileName: "x.docx" });
    const logs = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "contract_trame.upload"));
    expect(logs).toHaveLength(1);
  });

  it("le CDI du poste est rempli depuis la trame : PDF à signer et Word", async () => {
    const doc = (await availableDocuments(A.ctx, emp)).find((d) => d.kind === "contrat")!;
    expect(doc).toMatchObject({ docx: true, missing: [], blocked: null });
    expect(doc.detail).toContain("trame de l'établissement");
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

  it("C07-076 : une trame qui en remplace une autre le dit, à l'écran et au journal", async () => {
    const r = await uploadTrames(A.ctx, est, [{ name: "v2.docx", bytes: trame() }]);
    expect(r.saved[0]).toMatchObject({ fileName: "v2.docx", replaced: "14_CDI-Chef_hotesse-42H.docx" });
    const logs = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "contract_trame.upload"));
    expect(logs.map((l) => (l.before as { fileName?: string } | null)?.fileName ?? null).sort()).toEqual([
      "14_CDI-Chef_hotesse-42H.docx",
      null,
    ]);
  });

  it("trame retirée : le poste reprend le modèle ALTAIR", async () => {
    await deleteTrame(A.ctx, est, "Responsable hôtesse");
    const doc = (await availableDocuments(A.ctx, emp)).find((d) => d.kind === "contrat")!;
    expect(doc.docx).toBeFalsy();
    const logs = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "contract_trame.delete"));
    expect(logs).toHaveLength(1);
  });

  it("un lot de contrats laisse passer les autres demandes entre deux lectures (C13-180)", async () => {
    const lourd = zipSync({ "word/document.xml": strToU8("<w:p></w:p>".repeat(29_000)) });
    let tours = 0;
    let fini = false;
    const compter = () => {
      tours++;
      if (!fini) setImmediate(compter);
    };
    setImmediate(compter);
    const files = Array.from({ length: 12 }, (_, i) => ({ name: `${i}.docx`, bytes: lourd }));
    const r = await uploadTrames(A.ctx, est, files);
    fini = true;
    expect(r.rejected).toHaveLength(12);
    expect(tours).toBeGreaterThan(6);
  });
});
