import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { PDFDocument } from "pdf-lib";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { addContract, endContract } from "@/lib/services/team/team-contrats";
import { createEmployee } from "@/lib/services/team/team";
import { createShift } from "@/lib/services/team/planning";
import { setAbsence } from "@/lib/services/team/planning-absences";
import {
  HrDocumentError,
  availableDocuments,
  deleteEmployerSignature,
  employeeDossier,
  employerSignatureInfo,
  generateHrDocument,
  saveEmployerSignature,
  updateEmployer,
} from "@/lib/services/team/hr-documents";
import { saveMailSettings } from "@/lib/services/core/mail";
import { requestSignature } from "@/lib/services/team/signatures";
import { runSignatureReminders } from "@/lib/services/team/signatures-rappels";
import { sendSignatureCode, signDocument } from "@/lib/services/team/signatures-signataire";
import { SignatureError } from "@/lib/services/team/signatures-commun";
import { uploadEmployeeFileDetailed } from "@/lib/services/team/employee-fichiers";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { testPng, testPngDataUrl } from "../fixtures/png";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement ; ALTAIR_MAIL_TRANSPORT=log : aucun envoi réseau.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, emp: string, contractId: string;
const META = { ip: "203.0.113.9", userAgent: "vitest" };
const as = (role: AccessContext["role"]): AccessContext => ({ ...A.ctx, role });
const outbox = (kind: string) =>
  db
    .select()
    .from(schema.emailOutbox)
    .where(and(eq(schema.emailOutbox.organizationId, A.org.id), eq(schema.emailOutbox.kind, kind)))
    .orderBy(schema.emailOutbox.createdAt);
const readText = async (bytes: Uint8Array) => {
  const { extractText, getDocumentProxy } = await import("../aides/texte-pdf");
  return (await extractText(await getDocumentProxy(new Uint8Array(bytes)), { mergePages: true })).text;
};
const pdfText = async (b: Uint8Array) => (await PDFDocument.load(b)).getPageCount();

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Papier");
  B = await makeTenant("Ailleurs");
  const co = await createCompany(A.ctx, { legalName: "Papier Restauration SAS", legalForm: "SAS", siren: "123456782" });
  est = (
    await createEstablishment(A.ctx, {
      companyId: co.id,
      name: "Papier Paris",
      addressLine: "1 rue Exemple",
      postalCode: "75000",
      city: "Paris",
    })
  ).id;
  await updateEmployer(A.ctx, est, {
    representativeName: "Alex Exemple",
    representativeTitle: "Gérant",
    siret: "123 456 789 00007",
    addressLine: "1 rue Exemple",
    postalCode: "75000",
    city: "Paris",
  });
  await saveMailSettings(
    A.ctx,
    { address: "resto@gmail.com", senderName: "Papier", appPassword: "abcd efgh ijkl mnop" },
    "https://altair.test",
  );
  emp = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      gender: "F",
      firstName: "Léa",
      birthName: "Fictive",
      email: "lea@test.local",
      birthDate: "1995-03-01",
      addressLine: "2 rue Fictive",
      postalCode: "75000",
      city: "Paris",
      contract: {
        kind: "cdi",
        startDate: "2026-01-05",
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

describe("Signature de l'employeur", () => {
  it("tracée une fois, apposée sur les documents générés, réservée à team.manage", async () => {
    const before = await generateHrDocument(A.ctx, emp, "attestation", null);
    await expect(saveEmployerSignature(as("chef"), est, testPngDataUrl())).rejects.toThrow(PermissionDeniedError);
    await expect(saveEmployerSignature(A.ctx, est, "")).rejects.toThrow(/Tracez/);
    await expect(saveEmployerSignature(A.ctx, est, "data:image/png;base64,AAAA")).rejects.toThrow(HrDocumentError);
    await saveEmployerSignature(A.ctx, est, testPngDataUrl());
    await saveEmployerSignature(A.ctx, est, testPngDataUrl(140, 50));
    expect(await employerSignatureInfo(A.ctx, est)).toMatchObject({ signerName: "Alex Exemple" });
    const after = await generateHrDocument(A.ctx, emp, "attestation", null);
    expect(after.bytes.length).toBeGreaterThan(before.bytes.length);
    await expect(employerSignatureInfo(B.ctx, est)).rejects.toThrow();
    const logs = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "employer.signature_set"));
    expect(logs).toHaveLength(2);
    await deleteEmployerSignature(A.ctx, est);
    expect((await employerSignatureInfo(A.ctx, est)).dataUrl).toBeNull();
    await saveEmployerSignature(A.ctx, est, testPngDataUrl());
  });
});

describe("Relevé d'heures mensuel", () => {
  it("planning, pointage et absence du mois ; un mois futur est refusé ; signable mois par mois", async () => {
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: emp,
      team: "Salle",
      date: "2026-10-05",
      startTime: "11:00",
      endTime: "15:00",
      breakMinutes: 0,
    });
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: emp,
      team: "Salle",
      date: "2026-10-06",
      startTime: "18:00",
      endTime: "23:00",
      breakMinutes: 0,
    });
    await db.insert(schema.clockEvents).values([
      {
        organizationId: A.org.id,
        establishmentId: est,
        employeeId: emp,
        kind: "in",
        at: new Date("2026-10-06T16:02:00Z"),
        day: "2026-10-06",
        source: "borne",
        createdBy: A.userId,
      },
      {
        organizationId: A.org.id,
        establishmentId: est,
        employeeId: emp,
        kind: "out",
        at: new Date("2026-10-06T21:10:00Z"),
        day: "2026-10-06",
        source: "borne",
        createdBy: A.userId,
      },
    ]);
    await setAbsence(A.ctx, { employeeId: emp, date: "2026-10-09", kind: "conge_paye" });
    expect((await availableDocuments(A.ctx, emp)).find((d) => d.kind === "releve_heures")?.needsInput).toBe(true);
    await expect(generateHrDocument(A.ctx, emp, "releve_heures", null)).rejects.toThrow(/mois/);
    await expect(
      generateHrDocument(A.ctx, emp, "releve_heures", null, undefined, { month: "2099-01" }),
    ).rejects.toThrow(/mois/);
    const r = await generateHrDocument(A.ctx, emp, "releve_heures", null, undefined, { month: "2026-10" });
    expect(r.fileName).toBe("releve-d-heures-mensuel-lea-fictive-10-2026.pdf");
    expect(r.info.title).toBe("Relevé d'heures mensuel · Léa Fictive · 10/2026");
    const oct = (await requestSignature(A.ctx, emp, "releve_heures", null, { month: "2026-10" })).id;
    const nov = (await requestSignature(A.ctx, emp, "releve_heures", null, { month: "2026-11" })).id;
    const rows = await db
      .select({ id: schema.signatureRequests.id, status: schema.signatureRequests.status })
      .from(schema.signatureRequests)
      .where(eq(schema.signatureRequests.employeeId, emp));
    expect(rows.find((x) => x.id === oct)?.status).toBe("en_attente");
    expect(rows.find((x) => x.id === nov)?.status).toBe("en_attente");
    await requestSignature(A.ctx, emp, "releve_heures", null, { month: "2026-10" });
    const [again] = await db
      .select({ status: schema.signatureRequests.status })
      .from(schema.signatureRequests)
      .where(eq(schema.signatureRequests.id, oct));
    expect(again!.status).toBe("annule");
  });

  it("mois en cours : arrêté au jour même, sans les services à venir (C02-072)", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-10-05T18:00:00Z") });
    try {
      const r = await generateHrDocument(A.ctx, emp, "releve_heures", null, undefined, { month: "2026-10" });
      const text = await readText(r.bytes);
      expect(text).toContain("relevé arrêté au 05/10/2026");
      expect(text).toContain("lun. 05/10");
      expect(text).not.toContain("mar. 06/10");
      expect(text).toMatch(/Total du mois\s+4 h 00\s+4 h 00/);
    } finally {
      vi.useRealTimers();
    }
    const done = await generateHrDocument(A.ctx, emp, "releve_heures", null, undefined, { month: "2026-10" });
    const text = await readText(done.bytes);
    expect(text).toContain("mar. 06/10");
    expect(text).not.toContain("relevé arrêté");
  });

  it("après une réembauche, un ancien mois garde le contrat de l'époque (C02-073)", async () => {
    const contract = { kind: "cdi" as const, hourlyRateGross: "13" };
    const { id } = await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Noé",
      birthName: "Fictif",
      contract: { ...contract, startDate: "2026-01-05", position: "Commis", weeklyHours: "24" },
    });
    const [first] = await db
      .select({ id: schema.employeeContracts.id })
      .from(schema.employeeContracts)
      .where(eq(schema.employeeContracts.employeeId, id));
    await endContract(A.ctx, first!.id, { endDate: "2026-03-31", endReason: "demission" });
    await addContract(A.ctx, id, {
      ...contract,
      startDate: "2026-09-01",
      position: "Serveur",
      weeklyHours: "39",
    } as never);
    const of = async (month: string) =>
      readText((await generateHrDocument(A.ctx, id, "releve_heures", null, undefined, { month })).bytes);
    expect(await of("2026-02")).toMatch(/24 h par semaine/);
    expect(await of("2026-06")).not.toMatch(/h par semaine/);
    expect(await of("2026-10")).toMatch(/39 h par semaine/);
  });
});

describe("Départ : solde de tout compte signé avec signature tracée", () => {
  let reqId: string, token: string;
  it("proposé dès qu'une date de fin existe ; montants vérifiés", async () => {
    expect((await availableDocuments(A.ctx, emp)).some((d) => d.kind === "solde_tout_compte")).toBe(false);
    await endContract(A.ctx, contractId, { endDate: "2026-11-15", endReason: "demission" });
    expect((await availableDocuments(A.ctx, emp)).find((d) => d.kind === "solde_tout_compte")).toMatchObject({
      needsInput: true,
      missing: [],
    });
    await expect(
      generateHrDocument(A.ctx, emp, "solde_tout_compte", contractId, undefined, { stc_salaire: "12,345" }),
    ).rejects.toThrow(/Montant invalide/);
    const draft = await generateHrDocument(A.ctx, emp, "solde_tout_compte", contractId);
    expect(await pdfText(draft.bytes)).toBeGreaterThan(0);
    reqId = (
      await requestSignature(A.ctx, emp, "solde_tout_compte", contractId, {
        stc_salaire: "1 234,56",
        stc_conges: "310,20",
      })
    ).id;
    token = /#jeton=([\w-]+)/.exec((await outbox("signature_demande")).at(-1)!.text)![1]!;
  });
  it("signature tracée vérifiée, reproduite sur l'exemplaire scellé, rangé en fin de contrat", async () => {
    await sendSignatureCode({ token }, META);
    const code = /(\d{6})/.exec((await outbox("signature_code")).at(-1)!.subject)![1]!;
    await expect(
      signDocument(
        { token },
        { code, typedName: "Léa Fictive", consent: true, drawing: "data:image/png;base64,QUJD" },
        META,
      ),
    ).rejects.toThrow(SignatureError);
    await signDocument({ token }, { code, typedName: "Léa Fictive", consent: true, drawing: testPngDataUrl() }, META);
    const [row] = await db.select().from(schema.signatureRequests).where(eq(schema.signatureRequests.id, reqId));
    expect(row!.status).toBe("signe");
    expect(Buffer.from(row!.drawnSignature!).equals(Buffer.from(testPng()))).toBe(true);
    expect(row!.signedPdf!.length).toBeGreaterThan(row!.documentPdf.length);
    const [f] = await db.select().from(schema.employeeFiles).where(eq(schema.employeeFiles.id, row!.fileId!));
    expect(f!.category).toBe("fin_contrat");
  });
});

describe("Relances automatiques", () => {
  it("à J+3 puis J+7, nouveau lien, jamais la nuit ni pour une démo, 2 au plus", async () => {
    const [p] = await db
      .select()
      .from(schema.signatureRequests)
      .where(and(eq(schema.signatureRequests.employeeId, emp), eq(schema.signatureRequests.status, "en_attente")));
    const t0 = p!.createdAt.getTime();
    expect((await runSignatureReminders(new Date(t0 + 4 * 86_400_000), 23)).sent).toBe(0);
    expect((await runSignatureReminders(new Date(t0 + 2 * 86_400_000), 10)).sent).toBe(0);
    const pending = (
      await db
        .select()
        .from(schema.signatureRequests)
        .where(
          and(eq(schema.signatureRequests.organizationId, A.org.id), eq(schema.signatureRequests.status, "en_attente")),
        )
    ).length;
    // Salarié avec un compte : la relance arrive aussi dans sa cloche, à la place de la demande (audit notifications, tour 23).
    await db.update(schema.employees).set({ userId: A.userId }).where(eq(schema.employees.id, emp));
    const bell = async () =>
      (await db.select().from(schema.notifications).where(eq(schema.notifications.userId, A.userId))).filter(
        (n) => n.kind === "document_a_signer" && !n.readAt,
      );
    expect(await bell()).toHaveLength(0);
    expect((await runSignatureReminders(new Date(t0 + 4 * 86_400_000), 10)).sent).toBe(pending);
    const told = await bell();
    expect(told.length).toBeGreaterThan(0);
    expect(told[0]!.body).toMatch(/^Rappel : /);
    expect((await runSignatureReminders(new Date(t0 + 4 * 86_400_000 + 3_600_000), 10)).sent).toBe(0);
    expect((await runSignatureReminders(new Date(t0 + 8 * 86_400_000), 10)).sent).toBe(pending);
    expect(await bell()).toHaveLength(told.length);
    await db.update(schema.employees).set({ userId: null }).where(eq(schema.employees.id, emp));
    expect((await runSignatureReminders(new Date(t0 + 12 * 86_400_000), 10)).sent).toBe(0);
    const mails = await outbox("signature_relance");
    expect(mails).toHaveLength(pending * 2);
    expect(mails[0]!.text).toContain("https://altair.test/signer#jeton=");
    const [after] = await db.select().from(schema.signatureRequests).where(eq(schema.signatureRequests.id, p!.id));
    expect(after!.tokenHash).not.toBe(p!.tokenHash);
    expect(after!.events.filter((e) => e.event === "relance")).toHaveLength(2);
  });
});

describe("Dossier salarié numérique", () => {
  it("calculé sans saisie : signatures, fichiers, fiche ; santé réservée ; isolé", async () => {
    let d = await employeeDossier(A.ctx, emp);
    const by = () => Object.fromEntries(d.items.map((i) => [i.code, i.status]));
    expect(by()).toMatchObject({
      contrat: "manquant",
      dpae: "manquant",
      identite: "manquant",
      nir: "manquant",
      email: "ok",
      visite: "manquant",
      stc: "ok",
    });
    await uploadEmployeeFileDetailed(A.ctx, emp, { category: "dpae", fileName: "dpae.png", bytes: testPng() });
    d = await employeeDossier(A.ctx, emp);
    expect(by().dpae).toBe("ok");
    expect((await employeeDossier(as("manager"), emp)).items.find((i) => i.code === "visite")?.status).toBe("reserve");
    await expect(employeeDossier(B.ctx, emp)).rejects.toThrow();
    // Titre de travail : la fiche le cache à qui n'a pas les données sensibles, le dossier aussi (C02-132).
    await db.execute(
      sql`update employees set work_permit_type = 'Titre fictif', work_permit_expiry = '2030-01-10' where id = ${emp}`,
    );
    const permit = async (ctx: AccessContext) =>
      (await employeeDossier(ctx, emp)).items.find((i) => i.code === "titre")?.detail;
    expect(await permit(A.ctx)).toContain("10/01/2030");
    for (const role of ["chef", "controller", "manager"] as const) expect(await permit(as(role))).toBeUndefined();
  });
});
