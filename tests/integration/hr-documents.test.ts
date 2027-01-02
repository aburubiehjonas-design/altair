import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { addContract, endContract } from "@/lib/services/team/team-contrats";
import { createEmployee } from "@/lib/services/team/team";
import {
  HrDocumentError,
  availableDocuments,
  generateHrDocument,
  getEmployer,
  updateEmployer,
} from "@/lib/services/team/hr-documents";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, emp: string, c0: string | undefined, a1: string;
const as = (role: AccessContext["role"]): AccessContext => ({ ...A.ctx, role });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Docs");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Docs Restauration SAS", legalForm: "SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Docs Paris" })).id;
  emp = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Cuisine",
      gender: "M",
      firstName: "Hugo",
      birthName: "Exemple",
      birthDate: "1990-05-02",
      addressLine: "3 rue Fictive",
      postalCode: "75000",
      city: "Paris",
      contract: {
        kind: "cdi",
        startDate: "2026-01-05",
        position: "Commis",
        weeklyHours: "39",
        hourlyRateGross: "12,5",
      },
    })
  ).id;
  [c0] = (
    await db
      .select({ id: schema.employeeContracts.id })
      .from(schema.employeeContracts)
      .where(eq(schema.employeeContracts.employeeId, emp))
  ).map((r) => r.id);
  a1 = (
    await addContract(A.ctx, emp, {
      kind: "cdi",
      startDate: "2026-06-01",
      position: "Cuisinier",
      weeklyHours: "39",
      hourlyRateGross: "13,5",
      amendsId: c0,
      retroReason: "Avenant saisi après coup (test)",
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

describe("Documents RH", () => {
  it("bloque tant que les mentions employeur manquent", async () => {
    const docs = await availableDocuments(A.ctx, emp);
    expect(docs.map((d) => d.kind)).toEqual([
      "contrat",
      "avenant",
      "releve_heures",
      "attestation",
      "avertissement",
      "acompte",
    ]);
    expect(docs[0]!.missing).toContain("Nom du représentant de l'employeur (Réglages › Mes restaurants)");
    await expect(generateHrDocument(A.ctx, emp, "contrat", c0!)).rejects.toThrow(HrDocumentError);
  });

  it("mentions employeur validées et enregistrées", async () => {
    await expect(updateEmployer(A.ctx, est, { siret: "123" })).rejects.toThrow(/SIRET/);
    await updateEmployer(A.ctx, est, {
      representativeName: "Alex Exemple",
      representativeTitle: "Président",
      siret: "123 456 789 00007",
      apeCode: "56.10a",
      addressLine: "1 rue Exemple",
      postalCode: "75000",
      city: "Paris",
      pensionFund: "Caisse fictive",
    });
    const { employer } = await getEmployer(A.ctx, est);
    expect(employer.siret).toBe("12345678900007");
    expect(employer.apeCode).toBe("56.10A");
    expect(employer.address).toBe("1 rue Exemple, 75000 Paris");
    expect(employer.pensionFund).toBe("Caisse fictive");
  });

  it("génère contrat, avenant et attestation (PDF) avec audit", async () => {
    for (const [kind, id] of [
      ["contrat", c0!],
      ["avenant", a1],
      ["attestation", null],
    ] as const) {
      const r = await generateHrDocument(A.ctx, emp, kind, id);
      expect(Buffer.from(r.bytes.slice(0, 5)).toString()).toBe("%PDF-");
      expect(r.fileName).toMatch(/hugo-exemple-\d{4}-\d{2}-\d{2}\.pdf$/);
    }
    await expect(generateHrDocument(A.ctx, emp, "avenant", c0!)).rejects.toThrow(/pas un avenant/);
    await expect(generateHrDocument(A.ctx, emp, "certificat", a1)).rejects.toThrow(/fin du contrat/);
    const logs = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "document.generate"));
    expect(logs).toHaveLength(3);
  });

  it("NIR et titre de travail réservés au droit « données sensibles » dans les contrats", async () => {
    const text = async (bytes: Uint8Array) => {
      const { getDocumentProxy, extractText } = await import("../aides/texte-pdf");
      return (await extractText(await getDocumentProxy(new Uint8Array(bytes)), { mergePages: true })).text;
    };
    const nirEmp = (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Salle",
        gender: "F",
        firstName: "Lina",
        birthName: "Fictive",
        birthDate: "1985-05-01",
        addressLine: "4 rue Fictive",
        postalCode: "75000",
        city: "Paris",
        socialSecurity: "285057800608441",
        contract: {
          kind: "cdi",
          startDate: "2026-02-02",
          position: "Serveuse",
          weeklyHours: "35",
          hourlyRateGross: "12,8",
        },
      })
    ).id;
    const [c] = await db
      .select({ id: schema.employeeContracts.id })
      .from(schema.employeeContracts)
      .where(eq(schema.employeeContracts.employeeId, nirEmp));
    const owner = await text((await generateHrDocument(A.ctx, nirEmp, "contrat", c!.id)).bytes);
    expect(owner).toContain("2 85 05 78 006 084 41");
    const manager = await text((await generateHrDocument(as("manager"), nirEmp, "contrat", c!.id)).bytes);
    expect(manager).not.toContain("006 084");
  });

  it("certificat de travail après la sortie ; droits et isolement", async () => {
    await endContract(A.ctx, a1, { endDate: "2026-10-31", endReason: "demission" });
    expect((await availableDocuments(A.ctx, emp)).map((d) => d.kind)).toContain("certificat");
    const r = await generateHrDocument(A.ctx, emp, "certificat", a1);
    expect(r.fileName).toMatch(/^certificat-de-travail-/);
    // Mutuelle et prévoyance maintenues pour tous les départs, sauf la faute lourde (L911-8, C02-220).
    const { getDocumentProxy, extractText } = await import("../aides/texte-pdf");
    const kept = async (endReason: string) => {
      await endContract(A.ctx, a1, { endDate: "2026-10-31", endReason });
      const { bytes } = await generateHrDocument(A.ctx, emp, "certificat", a1);
      const { text } = await extractText(await getDocumentProxy(new Uint8Array(bytes)), { mergePages: true });
      return text.includes("portabilité");
    };
    expect([await kept("faute_grave"), await kept("faute_lourde"), await kept("demission")]).toEqual([
      true,
      false,
      true,
    ]);
    await expect(generateHrDocument(as("chef"), emp, "attestation", null)).rejects.toThrow(PermissionDeniedError);
    await expect(availableDocuments(B.ctx, emp)).rejects.toThrow(HrDocumentError);
    const appr = (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Cuisine",
        firstName: "Zoé",
        birthName: "Fictive",
        contract: {
          kind: "apprentissage",
          startDate: "2026-09-01",
          endDate: "2028-08-31",
          position: "Apprentie",
          weeklyHours: "35",
          hourlyRateGross: "7",
        },
      })
    ).id;
    const d = await availableDocuments(A.ctx, appr);
    expect(d[0]!.blocked).toMatch(/Cerfa/);
  });
});
