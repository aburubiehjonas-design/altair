import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import {
  HrDocumentError,
  deleteEmployerSignature,
  deleteEmployerStamp,
  employerSignatureInfo,
  generateHrDocument,
  saveEmployerInitials,
  saveEmployerSignature,
  saveEmployerStamp,
  updateEmployer,
  withCompanyMarks,
} from "@/lib/services/team/hr-documents";
import { saveMailSettings } from "@/lib/services/core/mail";
import { openFileData } from "@/lib/team/file-crypt";
import { requestSignature } from "@/lib/services/team/signatures";
import { signWithMySignature } from "@/lib/services/team/signatures-signataire";
import { SignatureError } from "@/lib/services/team/signatures-commun";
import { PlanningSignatureError } from "@/lib/services/team/planning-signatures-commun";
import { mySignatureOnFile, saveMySignature } from "@/lib/services/team/planning-signatures-salarie";
import { acceptInvite } from "@/lib/services/team/employee-invitations";
import { grantEmployeeAccess, setEmployeePassword } from "@/lib/services/team/employee-acces";
import { changePassword } from "@/lib/services/account/account";
import { loadAccessContext } from "@/lib/services/core/access";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { testPngDataUrl } from "../fixtures/png";
import { makeTenant, resetTestDatabase } from "./helpers";

// Signataire, paraphe et tampon (v0.286). Données fictives ; ALTAIR_MAIL_TRANSPORT=log : aucun envoi réseau.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, emp: string, contractId: string, empCtx: AccessContext;
const META = { ip: "203.0.113.5", userAgent: "Test/1.0 (iPhone)" };
const as = (role: AccessContext["role"]): AccessContext => ({ ...A.ctx, role });
// Plus petit JPEG reconnu par ses premiers octets (le PDF n'est pas généré avec : contrôle d'entrée seulement).
const JPEG_HEAD = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]).toString("base64")}`;

const mentions = {
  representativeName: "Jean DUPONT",
  representativeTitle: "Président",
  siret: "123 456 789 00007",
  addressLine: "1 rue Exemple",
  postalCode: "75000",
  city: "Paris",
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tampon");
  B = await makeTenant("Ailleurs");
  const co = await createCompany(A.ctx, { legalName: "Tampon Restauration SAS", legalForm: "SAS", siren: "123456782" });
  est = (
    await createEstablishment(A.ctx, {
      companyId: co.id,
      name: "Tampon Paris",
      addressLine: "1 rue Exemple",
      postalCode: "75000",
      city: "Paris",
    })
  ).id;
  await updateEmployer(A.ctx, est, mentions);
  await saveMailSettings(
    A.ctx,
    { address: "resto@gmail.com", senderName: "Tampon", appPassword: "abcd efgh ijkl mnop" },
    "https://altair.test",
  );
  emp = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      gender: "F",
      firstName: "Léa",
      birthName: "Martin",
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
  const g = await grantEmployeeAccess(A.ctx, emp);
  const s = await acceptInvite(g.token!, "MotDePasse-Lea-1", META);
  empCtx = (await loadAccessContext(s.userId, A.org.id))!;
});
afterAll(async () => {
  await pool.end();
});

describe("Signataire de l'établissement (v0.286)", () => {
  it("paraphe automatique (« DUPONT Jean » → J.D.) puis modifiable, tampon PNG ou JPEG vérifié, réservé à team.manage, isolé", async () => {
    let info = await employerSignatureInfo(A.ctx, est);
    expect(info).toMatchObject({
      dataUrl: null,
      stampDataUrl: null,
      initials: "J.D.",
      initialsCustom: false,
      representativeName: "Jean DUPONT",
    });
    await expect(saveEmployerInitials(as("chef"), est, "J.D.")).rejects.toThrow(PermissionDeniedError);
    await expect(saveEmployerInitials(A.ctx, est, "J.D.<script>")).rejects.toThrow(HrDocumentError);
    await saveEmployerInitials(A.ctx, est, "JD");
    info = await employerSignatureInfo(A.ctx, est);
    expect(info).toMatchObject({ initials: "JD", initialsCustom: true, autoInitials: "J.D.", dataUrl: null });
    await saveEmployerInitials(A.ctx, est, "");
    expect((await employerSignatureInfo(A.ctx, est)).initials).toBe("J.D.");

    await expect(saveEmployerStamp(A.ctx, est, "data:image/gif;base64,R0lGODlh")).rejects.toThrow(/PNG ou JPEG/);
    await expect(saveEmployerStamp(A.ctx, est, "data:image/png;base64,QUJD")).rejects.toThrow(/PNG ou JPEG/);
    await expect(
      saveEmployerStamp(A.ctx, est, `data:image/png;base64,${Buffer.alloc(310 * 1024).toString("base64")}`),
    ).rejects.toThrow(/300 Ko/);
    await saveEmployerStamp(A.ctx, est, JPEG_HEAD);
    expect((await employerSignatureInfo(A.ctx, est)).stampDataUrl).toMatch(/^data:image\/jpeg;base64,/);
    await saveEmployerStamp(A.ctx, est, testPngDataUrl(200, 90));
    expect((await employerSignatureInfo(A.ctx, est)).stampDataUrl).toMatch(/^data:image\/png;base64,/);
    await expect(employerSignatureInfo(B.ctx, est)).rejects.toThrow();
    const actions = (
      await db
        .select({ a: schema.auditLog.action })
        .from(schema.auditLog)
        .where(eq(schema.auditLog.organizationId, A.org.id))
    ).map((r) => r.a);
    expect(actions).toEqual(expect.arrayContaining(["employer.initials_set", "employer.stamp_set"]));
  });

  it("le gérant change : ni l'ancienne signature ni l'ancien paraphe ne sont apposés, le tampon reste (C07-037)", async () => {
    const nommer = (representativeName: string) => updateEmployer(A.ctx, est, { ...mentions, representativeName });
    await saveEmployerSignature(A.ctx, est, testPngDataUrl());
    await saveEmployerInitials(A.ctx, est, "JD");
    // Même personne écrite autrement : rien ne change.
    await nommer("M. DUPONT Jean");
    expect(await employerSignatureInfo(A.ctx, est)).toMatchObject({ initials: "JD", replacedSigner: null });
    await nommer("Zoé Exemple");
    expect(await employerSignatureInfo(A.ctx, est)).toMatchObject({
      dataUrl: null,
      initialsCustom: false,
      replacedSigner: "Jean DUPONT",
    });
    expect((await employerSignatureInfo(A.ctx, est)).stampDataUrl).not.toBeNull();
    const [co] = await db.select().from(schema.companies).where(eq(schema.companies.organizationId, A.org.id));
    expect((await withCompanyMarks(A.org.id, co!.id, [])).sig).toMatchObject({ png: null, signerName: "Zoé Exemple" });
    // Le nouveau trace la sienne : elle sert aussitôt, sans le paraphe de l'ancien.
    await saveEmployerSignature(A.ctx, est, testPngDataUrl());
    const info = await employerSignatureInfo(A.ctx, est);
    expect(info).toMatchObject({ replacedSigner: null, initialsCustom: false });
    expect(info.dataUrl).not.toBeNull();
    await deleteEmployerSignature(A.ctx, est);
    await nommer("Jean DUPONT");
    expect((await employerSignatureInfo(A.ctx, est)).dataUrl).toBeNull();
  });

  it("signature et tampon apposés et déplaçables ; tampon retiré à la demande ; supprimer la signature garde le tampon", async () => {
    const bare = await generateHrDocument(A.ctx, emp, "attestation", null, undefined, { noStamp: "1" });
    const stamped = await generateHrDocument(A.ctx, emp, "attestation", null);
    expect(stamped.bytes.length).toBeGreaterThan(bare.bytes.length);
    await saveEmployerSignature(A.ctx, est, testPngDataUrl());
    const signed = await generateHrDocument(A.ctx, emp, "attestation", null, undefined, {
      sigDx: "40",
      sigDy: "-10",
      stampDx: "-500",
      stampDy: "abc",
    });
    expect(signed.bytes.length).toBeGreaterThan(stamped.bytes.length);
    await deleteEmployerSignature(A.ctx, est);
    const info = await employerSignatureInfo(A.ctx, est);
    expect(info.dataUrl).toBeNull();
    expect(info.stampDataUrl).not.toBeNull();
    await deleteEmployerStamp(A.ctx, est);
    expect((await employerSignatureInfo(A.ctx, est)).stampDataUrl).toBeNull();
    await saveEmployerSignature(A.ctx, est, testPngDataUrl());
  });

  it("contrat : paraphes employeur et salarié en bas de chaque page", async () => {
    const plain = await generateHrDocument(A.ctx, emp, "attestation", null);
    const contract = await generateHrDocument(A.ctx, emp, "contrat", contractId);
    // Le paraphe s'ajoute aux contrats et avenants seulement ; ici on vérifie qu'il ne casse pas la génération.
    expect(Buffer.from(contract.bytes).subarray(0, 4).toString()).toBe("%PDF");
    expect(plain.bytes.length).toBeGreaterThan(0);
  });
});

describe("Mentions employeur dans Réglages › Mes restaurants (v0.286)", () => {
  it("le formulaire compact garde SIRET, APE et adresse de la fiche de l'établissement", async () => {
    await updateEmployer(
      A.ctx,
      est,
      { representativeName: "Jean DUPONT", representativeTitle: "Président", urssaf: "URSSAF Île-de-France" },
      undefined,
      { keepEstablishment: true },
    );
    const [e] = await db.select().from(schema.establishments).where(eq(schema.establishments.id, est));
    expect(e).toMatchObject({
      siret: "12345678900007",
      addressLine: "1 rue Exemple",
      postalCode: "75000",
      city: "Paris",
    });
  });
});

describe("Mon planning › Ma signature (v0.286)", () => {
  it("tracée une fois, paraphe automatique modifiable, refaite ; signe un document en un clic depuis son compte", async () => {
    expect(await mySignatureOnFile(empCtx)).toBeNull();
    await expect(saveMySignature(empCtx, { drawing: null, initials: "L.M." }, META)).rejects.toThrow(
      PlanningSignatureError,
    );
    await saveMySignature(empCtx, { drawing: testPngDataUrl(), initials: "" }, META);
    expect(await mySignatureOnFile(empCtx)).toMatchObject({
      initials: "L.M.",
      initialsCustom: false,
      autoInitials: "L.M.",
    });
    await saveMySignature(empCtx, { drawing: null, initials: "LM" }, META);
    expect(await mySignatureOnFile(empCtx)).toMatchObject({ initials: "LM", initialsCustom: true });
    await saveMySignature(empCtx, { drawing: testPngDataUrl(150, 60), initials: "LM" }, META);
    const [row] = await db
      .select()
      .from(schema.employeeSignatures)
      .where(eq(schema.employeeSignatures.employeeId, emp));
    expect(row!.ip).toBe(META.ip);

    const { id } = await requestSignature(A.ctx, emp, "contrat", contractId);
    await expect(signWithMySignature({ ...empCtx, userId: A.ctx.userId }, id, META)).rejects.toThrow(SignatureError);
    // RHP-05 (v0.597) : mot de passe fixé par le responsable → signature d'un clic refusée jusqu'au mot de passe à soi.
    await setEmployeePassword(A.ctx, emp, "Responsable-Connu-1");
    await expect(signWithMySignature(empCtx, id, META)).rejects.toThrow(/propre mot de passe/);
    await changePassword(
      empCtx.userId,
      { current: "Responsable-Connu-1", next: "Le-Mien-Rien-Qu-A-Moi-7", keepSessionId: "aucune" },
      META,
    );
    // C12-130 : tracé enregistré abîmé (envoi coupé) → refus clair, jamais un contrat « signé » sans signature.
    const mine = eq(schema.employeeSignatures.employeeId, emp);
    await db
      .update(schema.employeeSignatures)
      .set({ png: row!.png.subarray(0, 60) })
      .where(mine);
    await expect(signWithMySignature(empCtx, id, META)).rejects.toThrow(/abîmée/);
    await db.update(schema.employeeSignatures).set({ png: row!.png }).where(mine);
    // Boîte du restaurant déliée entre-temps : aucun e-mail ne part, ALTAIR ne l'annonce pas au salarié.
    await db
      .delete(schema.integrationConnections)
      .where(
        and(
          eq(schema.integrationConnections.organizationId, A.org.id),
          eq(schema.integrationConnections.provider, "gmail"),
        ),
      );
    expect(await signWithMySignature(empCtx, id, META)).toMatchObject({ emailed: false });
    const [r] = await db.select().from(schema.signatureRequests).where(eq(schema.signatureRequests.id, id));
    expect(r!.status).toBe("signe");
    expect(r!.signedName).toBe("Léa Martin");
    expect(r!.drawnSignature!.length).toBe(row!.png.length);
    // C12-131 : le certificat dit la preuve réelle, sans inventer un code reçu par e-mail ni un nom saisi.
    const { extractText, getDocumentProxy } = await import("../aides/texte-pdf");
    const signed = new Uint8Array(openFileData(r!.signedPdf!));
    const { text } = await extractText(await getDocumentProxy(signed), { mergePages: true });
    const certificat = text.slice(text.indexOf("CERTIFICAT DE SIGNATURE"));
    expect(certificat).toContain("connecté à son compte personnel");
    expect(certificat).not.toContain("code à usage unique");
    expect(certificat).not.toContain("Lu et approuvé");
    await expect(signWithMySignature(empCtx, id, META)).rejects.toThrow(/déjà signé/);
    const [audit] = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "signature.sign")));
    expect(audit!.after).toMatchObject({ via: "espace", proof: "compte" });
  });
});
