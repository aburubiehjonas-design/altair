import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isSealedFile, openFileData } from "@/lib/team/file-crypt";
import { asc, and, eq, sql } from "drizzle-orm";
import { PDFDocument } from "pdf-lib";
import { seal } from "@/lib/auth/secret-box";
import { pool, db, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { inviteMember, resendInvite } from "@/lib/services/account/members-invitations";
import { createEmployee } from "@/lib/services/team/team";
import { rectifyContract } from "@/lib/services/team/employee-file";
import { createShift, updateShift } from "@/lib/services/team/planning";
import { setWeekPublished } from "@/lib/services/team/planning-publication";
import { updateEmployer } from "@/lib/services/team/hr-documents";
import { loadAccessContext } from "@/lib/services/core/access";
import { acceptInvite } from "@/lib/services/team/employee-invitations";
import { decideAbsenceRequest, requestAbsence } from "@/lib/services/team/employee-demandes";
import { grantEmployeeAccess, setEmployeeAccessParts } from "@/lib/services/team/employee-acces";
import { myFiles } from "@/lib/services/team/employee-fichiers";
import {
  MailError,
  activeMailConfig,
  disconnectMail,
  enqueueMail,
  getMailSettings,
  saveMailSettings,
} from "@/lib/services/core/mail";
import { deliverOutbox } from "@/lib/services/core/mail-envoi";
import { SignatureError } from "@/lib/services/team/signatures-commun";
import {
  cancelSignature,
  listSignatures,
  requestSignature,
  resendSignature,
  signaturePdfForManager,
} from "@/lib/services/team/signatures";
import {
  mySignatures,
  refuseSignature,
  sendSignatureCode,
  signDocument,
  signatureDocument,
  signatureView,
} from "@/lib/services/team/signatures-signataire";
import { runSignatureReminders } from "@/lib/services/team/signatures-rappels";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { mondayOf } from "@/lib/team/planning";
import { accesArrete, connectPlatformMailbox, makeTenant, resetTestDatabase } from "./helpers";
import { dispatchNotification } from "@/lib/services/core/notification-center";

// Données fictives uniquement ; ALTAIR_MAIL_TRANSPORT=log : aucun envoi réseau.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, emp: string, contractId: string, empCtx: AccessContext;
const META = { ip: "203.0.113.7", userAgent: "vitest" };
const URL_ = "https://altair.test";
const future = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
const outbox = (kind?: string) =>
  db
    .select()
    .from(schema.emailOutbox)
    .where(
      kind
        ? and(eq(schema.emailOutbox.organizationId, A.org.id), eq(schema.emailOutbox.kind, kind))
        : eq(schema.emailOutbox.organizationId, A.org.id),
    )
    // Sans tri, PostgreSQL rend parfois les lignes dans un autre ordre, et « le dernier code » était celui d'avant.
    .orderBy(asc(schema.emailOutbox.createdAt));
const tokenFrom = (text: string) => /#jeton=([\w-]+)/.exec(text)![1]!;
const lastCode = async () => {
  const rows = await outbox("signature_code");
  return /(\d{6})/.exec(rows.filter((r) => r.status === "en_attente").at(-1)!.subject)![1]!;
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Courrier");
  B = await makeTenant("Ailleurs");
  const co = await createCompany(A.ctx, {
    legalName: "Courrier Restauration SAS",
    legalForm: "SAS",
    siren: "123456782",
  });
  est = (
    await createEstablishment(A.ctx, {
      companyId: co.id,
      name: "Courrier Paris",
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
    urssaf: "URSSAF Île-de-France",
  });
  const r = await createEmployee(A.ctx, {
    establishmentId: est,
    team: "Salle",
    gender: "F",
    firstName: "Léa",
    birthName: "Fictive",
    email: "lea@test.local",
    birthDate: "1995-03-01",
    birthPlace: "Lyon",
    nationality: "française",
    addressLine: "2 rue Fictive",
    postalCode: "75000",
    city: "Paris",
    contract: {
      kind: "cdi",
      startDate: "2026-01-05",
      trialEndDate: future(20),
      position: "Serveuse",
      weeklyHours: "35",
      hourlyRateGross: "12,5",
    },
  });
  emp = r.id;
  const [c] = await db.select().from(schema.employeeContracts).where(eq(schema.employeeContracts.employeeId, emp));
  contractId = c!.id;
});
afterAll(async () => {
  await pool.end();
});

describe("Boîte Gmail", () => {
  it("rien n'est mis en file tant que la boîte n'est pas configurée", async () => {
    expect(await activeMailConfig(A.org.id)).toBeNull();
    expect(await enqueueMail(db, A.org.id, { kind: "test", to: "x@test.local", subject: "s", text: "t" })).toBe(false);
    await expect(requestSignature(A.ctx, emp, "contrat", contractId)).rejects.toThrow(/Activez/);
  });

  it("valide la saisie, chiffre le mot de passe, teste et ne le renvoie jamais", async () => {
    await expect(
      saveMailSettings(
        { ...A.ctx, role: "manager" },
        { address: "resto@gmail.com", senderName: "Courrier", appPassword: "abcdabcdabcdabcd" },
        URL_,
      ),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(
      saveMailSettings(A.ctx, { address: "resto@gmail.com", senderName: "Courrier", appPassword: "court" }, URL_),
    ).rejects.toThrow(MailError);
    await expect(
      saveMailSettings(A.ctx, { address: "resto@gmail.com", senderName: "Courrier", appPassword: "" }, URL_),
    ).rejects.toThrow(/Saisissez/);
    const r = await saveMailSettings(
      A.ctx,
      { address: "Resto@Gmail.com", senderName: "Courrier", appPassword: "abcd efgh ijkl mnop" },
      URL_,
    );
    expect(r).toEqual({ ok: true, error: null });
    const [c] = await db
      .select()
      .from(schema.integrationConnections)
      .where(eq(schema.integrationConnections.organizationId, A.org.id));
    expect(c!.secretEnc).toMatch(/^v1\./);
    expect(JSON.stringify(c)).not.toContain("abcdefghijklmnop");
    const s = await getMailSettings(A.ctx);
    expect(s).toMatchObject({ address: "resto@gmail.com", hasPassword: true, status: "connected" });
    expect(JSON.stringify(s)).not.toContain("v1.");
    // Mot de passe vide : on garde l'existant.
    expect(
      (await saveMailSettings(A.ctx, { address: "resto@gmail.com", senderName: "Le Courrier", appPassword: "" }, URL_))
        .ok,
    ).toBe(true);
    expect(await activeMailConfig(B.org.id)).toBeNull();
  });
});

describe("Notifications", () => {
  it("invitation, planning publié puis modifié, demande d'absence et réponse", async () => {
    const g = await grantEmployeeAccess(A.ctx, emp);
    expect(g.emailed).toBe(true);
    const [inv] = await outbox("invitation");
    expect(inv!.toEmail).toBe("lea@test.local");
    expect(inv!.text).toContain(`${URL_}/bienvenue#jeton=${g.token}`);
    const s = await acceptInvite(g.token!, "MotDePasseLea-2026", META);
    empCtx = (await loadAccessContext(s.userId, A.org.id))!;

    const monday = mondayOf(future(7));
    const sh = await createShift(A.ctx, {
      establishmentId: est,
      employeeId: emp,
      team: "Salle",
      date: monday,
      startTime: "11:00",
      endTime: "15:00",
      breakMinutes: 0,
    });
    expect((await setWeekPublished(A.ctx, est, monday, true)).emailed).toBe(1);
    // v0.395 : republier sans changement pour elle ne lui écrit pas ; après un changement de ses horaires, « modifié ».
    expect((await setWeekPublished(A.ctx, est, monday, true)).emailed).toBe(0);
    await updateShift(A.ctx, sh.id, {
      establishmentId: est,
      employeeId: emp,
      team: "Salle",
      date: monday,
      startTime: "11:00",
      endTime: "16:00",
      breakMinutes: 0,
    });
    expect((await setWeekPublished(A.ctx, est, monday, true)).emailed).toBe(1);
    const plans = await outbox("planning");
    expect(plans.map((p) => p.subject.startsWith("Planning modifié"))).toEqual([false, true]);
    expect(plans[0]!.text).toMatch(/11:00 – 15:00/);
    expect(plans[0]!.text).not.toMatch(/12,5|IBAN|sécurité sociale/i);

    const reqId = await requestAbsence(empCtx, { kind: "conge_paye", startDate: future(30), endDate: future(31) });
    const [ask] = await outbox("absence_demande");
    expect(ask).toMatchObject({ toEmail: "resto@gmail.com" });
    expect(ask!.subject).toContain("Léa");
    await decideAbsenceRequest(A.ctx, reqId, false, "Effectif complet");
    const [ans] = await outbox("absence_reponse");
    expect(ans!.toEmail).toBe("lea@test.local");
    expect(ans!.text).toContain("Effectif complet");
    expect(ans!.text).toContain("/mon-planning/absences");
    expect(ans!.text).not.toContain("/moi/profil");

    // Alertes d'absence coupées par la salariée : son choix est respecté, même à l'adresse de sa fiche.
    const P = schema.notificationPreferences;
    await db.insert(P).values(
      (["in_app", "email", "push"] as const).map((channel) => ({
        organizationId: A.org.id,
        userId: empCtx.userId,
        category: "absences",
        channel,
        enabled: false,
      })),
    );
    const muted = await requestAbsence(empCtx, { kind: "conge_paye", startDate: future(40), endDate: future(41) });
    await decideAbsenceRequest(A.ctx, muted, true);
    expect(await outbox("absence_reponse")).toHaveLength(1);
    await db.delete(P).where(eq(P.userId, empCtx.userId));
    // Accès retiré : la réponse part à l'adresse de la fiche, sans lien vers un espace qu'elle n'ouvre plus (tour 115).
    const last = await requestAbsence(empCtx, { kind: "conge_paye", startDate: future(50), endDate: future(51) });
    await db.update(schema.users).set({ disabledAt: new Date() }).where(eq(schema.users.id, empCtx.userId));
    await decideAbsenceRequest(A.ctx, last, true);
    await db.update(schema.users).set({ disabledAt: null }).where(eq(schema.users.id, empCtx.userId));
    const byFile = await outbox("absence_reponse");
    expect(byFile).toHaveLength(2);
    expect(byFile.filter((m) => m.text.includes("/mon-planning/absences"))).toHaveLength(1);

    const d = await deliverOutbox(A.org.id);
    expect(d.failed).toBe(0);
    // L'invitation a déjà servi : son e-mail, encore en file ici, n'a plus de lien valable (C16-181).
    const rest = (await outbox()).filter((m) => m.kind !== "invitation");
    // Le premier planning attendait encore quand il a été modifié : seule la dernière version part (C16-286).
    // Les trois demandes d'absence ont été traitées avant l'envoi : le restaurant ne les reçoit plus (C16-289).
    expect(
      rest
        .filter((m) => m.status !== "envoye")
        .map((m) => m.subject)
        .sort(),
    ).toEqual([ask!.subject, ask!.subject, ask!.subject, plans[0]!.subject].sort());
  });
});

describe("Signature électronique", () => {
  let reqId: string, token: string;
  it("envoie le document figé avec un lien personnel", async () => {
    await expect(requestSignature(A.ctx, emp, "attestation", null)).rejects.toThrow(SignatureError);
    await expect(requestSignature({ ...A.ctx, role: "chef" }, emp, "contrat", contractId)).rejects.toThrow(
      PermissionDeniedError,
    );
    reqId = (await requestSignature(A.ctx, emp, "contrat", contractId)).id;
    const mail = (await outbox("signature_demande")).at(-1)!;
    token = tokenFrom(mail.text);
    expect(mail.toEmail).toBe("lea@test.local");
    // Audit RH R-19 : le salarié qui a un accès est aussi prévenu (cloche et téléphone), sans second e-mail.
    const notes = await db
      .select()
      .from(schema.notifications)
      .where(
        and(eq(schema.notifications.organizationId, A.org.id), eq(schema.notifications.kind, "document_a_signer")),
      );
    expect(notes.at(-1)).toMatchObject({ href: "/mon-planning/documents" });
    const [row] = await db.select().from(schema.signatureRequests).where(eq(schema.signatureRequests.id, reqId));
    expect(row!.tokenHash).not.toBe(token);
    expect(row!.documentSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(await signatureView({ token: "faux" }, META)).toBeNull();
    expect(await signatureView({ token }, META)).toMatchObject({ status: "en_attente", fullName: "Léa Fictive" });
    expect((await signatureView({ token }, META))!.email).toMatch(/^l•+a@test\.local$/);
    const doc = await signatureDocument({ token }, META);
    expect(Buffer.from(doc.bytes).subarray(0, 5).toString()).toBe("%PDF-");
    // Un autre tenant ne voit rien.
    await expect(listSignatures(B.ctx, emp)).resolves.toEqual([]);
    await expect(signaturePdfForManager(B.ctx, reqId)).rejects.toThrow(SignatureError);
  });

  it("une nouvelle demande pour le même contrat annule la précédente ; renvoi = nouveau lien", async () => {
    const second = (await requestSignature(A.ctx, emp, "contrat", contractId)).id;
    expect(await signatureView({ token }, META)).toMatchObject({ status: "annule" });
    reqId = second;
    await resendSignature(A.ctx, reqId);
    // Renvoyé : dit aussi dans la cloche et sur le téléphone, une seule alerte « non lue » à la fin.
    const bell = await db
      .select()
      .from(schema.notifications)
      .where(
        and(eq(schema.notifications.organizationId, A.org.id), eq(schema.notifications.kind, "document_a_signer")),
      );
    expect(bell.filter((n) => !n.readAt).map((n) => n.body)).toEqual([expect.stringMatching(/^Rappel : /)]);
    const links = (await outbox("signature_demande")).map((m) => tokenFrom(m.text));
    token = links.at(-1)!;
    expect(await signatureView({ token: links.at(-2)! }, META)).toBeNull();
    expect(await signatureView({ token }, META)).toMatchObject({ status: "en_attente" });
  });

  it("société suspendue : plus rien à signer par le lien, et tout reprend à la réouverture (C13-051)", async () => {
    const set = (suspendedAt: Date | null) =>
      db.update(schema.organizations).set({ suspendedAt }).where(eq(schema.organizations.id, A.org.id));
    await set(new Date());
    expect(await signatureView({ token }, META)).toBeNull();
    await expect(sendSignatureCode({ token }, META)).rejects.toThrow(/plus valable/);
    await set(null);
    expect(await signatureView({ token }, META)).toMatchObject({ status: "en_attente" });
  });

  it("code par e-mail : limité, vérifié, essais comptés", async () => {
    await expect(
      signDocument({ token }, { code: "123456", typedName: "Léa Fictive", consent: true }, META),
    ).rejects.toThrow(/Code expiré/);
    // Le restaurant a sa boîte : la demande en part, le code part de celle d'ALTAIR (C13-080).
    const T = await makeTenant("Exploitant");
    await db.update(schema.organizations).set({ isTest: true }).where(eq(schema.organizations.id, T.org.id));
    await db.insert(schema.integrationConnections).values({
      organizationId: T.org.id,
      provider: "gmail",
      status: "connected",
      secretEnc: seal("abcdabcdabcdabcd"),
      publicConfig: { address: "envoi@altair.example", senderName: "ALTAIR", appUrl: URL_ },
    });
    await db
      .insert(schema.platformSettings)
      .values({ id: 1, mailOrganizationId: T.org.id })
      .onConflictDoUpdate({ target: schema.platformSettings.id, set: { mailOrganizationId: T.org.id } });
    const sent = await sendSignatureCode({ token }, META);
    expect(sent.email).toContain("@test.local");
    expect((await outbox("signature_demande")).at(-1)!.via).toBeNull();
    expect((await outbox("signature_code")).at(-1)!.via).toBe("plateforme");
    await db.update(schema.platformSettings).set({ mailOrganizationId: null });
    await expect(sendSignatureCode({ token }, META)).rejects.toThrow(/patientez/);
    const code = await lastCode();
    const wrong = code === "000000" ? "111111" : "000000";
    await expect(
      signDocument({ token }, { code: wrong, typedName: "Léa Fictive", consent: true }, META),
    ).rejects.toThrow(/Code erroné/);
    await expect(
      signDocument({ token }, { code, typedName: "Quelqu'un d'autre", consent: true }, META),
    ).rejects.toThrow(/nom et prénom/);
    await expect(signDocument({ token }, { code, typedName: "Léa Fictive", consent: false }, META)).rejects.toThrow();
  });

  it("signe : PDF scellé avec certificat, rangé sur la fiche, envoyé aux deux parties", async () => {
    const code = await lastCode();
    // Un collègue vient de signer : le téléphone de la direction a déjà sonné il y a moins d'une heure (C16-358).
    const D = schema.notificationDeliveries;
    await db.insert(schema.pushSubscriptions).values({
      organizationId: A.org.id,
      userId: A.userId,
      endpoint: "https://fcm.googleapis.com/fcm/send/direction",
      p256dh: "B".repeat(87),
      auth: "a".repeat(22),
      label: "Chrome",
    });
    await dispatchNotification(db, A.org.id, [A.userId], {
      category: "documents_rh",
      kind: "document_signe",
      title: "Document signé par Paul Fictif",
      href: "/equipe",
    });
    const rings = () => db.$count(D, and(eq(D.userId, A.userId), eq(D.channel, "push"), eq(D.status, "en_attente")));
    const before = await rings();
    expect(before).toBeGreaterThan(0);
    expect(await signDocument({ token }, { code, typedName: "lea fictive", consent: true }, META)).toMatchObject({
      emailed: true,
    });
    expect(await rings()).toBe(before);
    expect(
      await db.$count(
        schema.notifications,
        and(eq(schema.notifications.userId, A.userId), eq(schema.notifications.kind, "document_signe")),
      ),
    ).toBe(2);
    const [row] = await db.select().from(schema.signatureRequests).where(eq(schema.signatureRequests.id, reqId));
    expect(row!.status).toBe("signe");
    expect(row!.events.map((e) => e.event)).toEqual(
      expect.arrayContaining(["envoi", "renvoi", "ouverture", "code_envoye", "code_errone", "signature"]),
    );
    // RHP-04 (v0.597) : contrat chiffré en base, relu en clair.
    expect(isSealedFile(row!.documentPdf) && isSealedFile(row!.signedPdf!)).toBe(true);
    const original = await PDFDocument.load(openFileData(row!.documentPdf)),
      signed = await PDFDocument.load(openFileData(row!.signedPdf!));
    expect(signed.getPageCount()).toBe(original.getPageCount() + 1);
    expect(row!.signedSha256).not.toBe(row!.documentSha256);
    const files = await myFiles(empCtx);
    expect(files.some((f) => f.category === "contrat" && f.title.startsWith("Contrat de travail"))).toBe(true);
    const done = await outbox("signature_faite");
    expect(done.map((m) => m.toEmail).sort()).toEqual(["lea@test.local", "resto@gmail.com"]);
    await expect(signDocument({ token }, { code, typedName: "Léa Fictive", consent: true }, META)).rejects.toThrow(
      /déjà signé/,
    );
    const mine = await signatureDocument({ token }, META);
    expect(mine.fileName).toMatch(/-signe\.pdf$/);
    // C13-024 : le lien de l'e-mail ne donne plus le contrat signé 14 jours après ; la personne le garde avec son compte.
    const signedAt = row!.signedAt!;
    const datedFrom = (d: Date) =>
      db.update(schema.signatureRequests).set({ signedAt: d }).where(eq(schema.signatureRequests.id, reqId));
    await datedFrom(new Date(Date.now() - 13 * 86_400_000));
    expect((await signatureDocument({ token }, META)).fileName).toMatch(/-signe\.pdf$/);
    await datedFrom(new Date(Date.now() - 15 * 86_400_000));
    await expect(signatureDocument({ token }, META)).rejects.toThrow(/Ce lien a expiré/);
    expect(await signatureView({ token }, META)).toMatchObject({ status: "signe", copyClosed: true });
    expect((await signatureDocument({ ctx: empCtx, id: reqId }, META)).fileName).toMatch(/-signe\.pdf$/);
    expect(await signatureView({ ctx: empCtx, id: reqId }, META)).toMatchObject({ copyClosed: false });
    await datedFrom(signedAt);
    // L'exemplaire signé ouvert par la direction est inscrit au journal des téléchargements (contrat = restreint depuis v0.611.5), comme par /fichiers/[id].
    // v0.611.5 : un manager (sans team.sensitive) n'ouvre pas le contrat signé.
    await expect(signaturePdfForManager({ ...A.ctx, role: "manager" }, reqId)).rejects.toThrow();
    const pdf = await signaturePdfForManager(A.ctx, reqId, { ip: "203.0.113.4" });
    expect(Buffer.from(pdf.bytes).equals(openFileData(row!.signedPdf!))).toBe(true);
    const [dl] = await db
      .select()
      .from(schema.fileDownloads)
      .where(and(eq(schema.fileDownloads.source, "signature_request"), eq(schema.fileDownloads.entityId, reqId)));
    expect(dl).toMatchObject({
      userId: A.userId,
      sensitivity: "restreint",
      sha256: row!.signedSha256,
      ip: "203.0.113.4",
    });
    expect((await mySignatures(empCtx)).find((x) => x.id === reqId)?.status).toBe("signe");
    const delivered = await deliverOutbox(A.org.id);
    expect(delivered.failed).toBe(0);
  });

  it("depuis l'espace salarié (session) : refus, et pas d'accès aux demandes d'un autre", async () => {
    const w = (
      await requestSignature(A.ctx, emp, "avertissement", contractId, {
        warningKind: "retard",
        rank: "1",
        date: future(-1),
        detail: "40 minutes de retard",
      })
    ).id;
    await expect(signatureView({ ctx: { ...A.ctx }, id: w }, META)).resolves.toBeNull();
    expect(await signatureView({ ctx: empCtx, id: w }, META)).toMatchObject({ status: "en_attente" });
    // C02-125 : un chef de cuisine consulte l'équipe, pas les avertissements ; la direction, si.
    const chef = { ...A.ctx, role: "chef" as const };
    expect((await listSignatures(chef, emp)).map((x) => x.id)).not.toContain(w);
    await expect(signaturePdfForManager(chef, w)).rejects.toThrow(PermissionDeniedError);
    expect((await signaturePdfForManager(A.ctx, w)).bytes.length).toBeGreaterThan(0);
    expect((await refuseSignature({ ctx: empCtx, id: w }, "Je conteste", META)).told).toBe(true);
    expect((await listSignatures(A.ctx, emp)).find((x) => x.id === w)).toMatchObject({
      status: "refuse",
      refusalNote: "Je conteste",
    });
    expect((await outbox("signature_refus"))[0]!.toEmail).toBe("resto@gmail.com");
    await expect(cancelSignature(A.ctx, w)).rejects.toThrow(/en attente/);
    // C02-062 : dit aussi dans l'application aux responsables, même sans boîte d'envoi du restaurant ; jamais au salarié.
    const told = await db
      .select()
      .from(schema.notifications)
      .where(and(eq(schema.notifications.organizationId, A.org.id), eq(schema.notifications.kind, "document_refuse")));
    expect(told.map((n) => [n.userId, n.title, n.href])).toEqual([
      [A.ctx.userId, "Signature refusée par Léa Fictive", `/equipe/${emp}?onglet=documents`],
    ]);
  });

  it("C02-063 : adresse corrigée sur la fiche, le renvoi et la relance ne partent plus à l'ancienne", async () => {
    const E = schema.employees,
      SR = schema.signatureRequests;
    const id = (await requestSignature(A.ctx, emp, "contrat", contractId)).id;
    const mails = async (kind: string) => (await outbox(kind)).filter((m) => m.signatureRequestId === id);
    const setEmail = (email: string | null) => db.update(E).set({ email }).where(eq(E.id, emp));
    try {
      await setEmail(null);
      await expect(resendSignature(A.ctx, id)).rejects.toThrow(/e-mail du salarié/);
      await setEmail("lea.corrigee@test.local");
      await resendSignature(A.ctx, id);
      expect((await mails("signature_demande")).at(-1)!.toEmail).toBe("lea.corrigee@test.local");
      expect((await db.select().from(SR).where(eq(SR.id, id)))[0]!.signerEmail).toBe("lea.corrigee@test.local");
      await setEmail("lea.nouvelle@test.local");
      await runSignatureReminders(new Date(Date.now() + 4 * 86_400_000), 10);
      expect((await mails("signature_relance")).map((m) => m.toEmail)).toEqual(["lea.nouvelle@test.local"]);
    } finally {
      await setEmail("lea@test.local");
      await cancelSignature(A.ctx, id);
    }
  });

  it("C02-101 : contrat rectifié ou corrigé, la demande en attente est annulée et la direction prévenue", async () => {
    const SR = schema.signatureRequests;
    const rectify = () =>
      rectifyContract(A.ctx, contractId, {
        position: "Serveuse",
        category: "employe",
        timeMeasure: "heures",
        reason: "Poste mal écrit",
      });
    const id = (await requestSignature(A.ctx, emp, "contrat", contractId)).id;
    expect((await rectify()).signaturesCancelled).toBe(1);
    const [r] = await db.select().from(SR).where(eq(SR.id, id));
    expect(r!.status).toBe("annule");
    expect(r!.events.at(-1)).toMatchObject({ event: "annulation" });
    // Rien en attente : rien à annoncer.
    expect((await rectify()).signaturesCancelled).toBe(0);
  });

  it("C02-102 : e-mail illisible, la relance ne coupe pas le lien reçu et le code n'est pas dit envoyé", async () => {
    const E = schema.employees,
      SR = schema.signatureRequests;
    const id = (await requestSignature(A.ctx, emp, "contrat", contractId)).id;
    const link = tokenFrom((await outbox("signature_demande")).find((m) => m.signatureRequestId === id)!.text);
    try {
      await db.update(E).set({ email: "lea@@test" }).where(eq(E.id, emp));
      await runSignatureReminders(new Date(Date.now() + 4 * 86_400_000), 10);
      expect(await signatureView({ token: link }, META)).toMatchObject({ status: "en_attente" });
      expect((await db.select().from(SR).where(eq(SR.id, id)))[0]!.remindersSent).toBe(0);
      await db.update(SR).set({ signerEmail: "lea@@test" }).where(eq(SR.id, id));
      await expect(sendSignatureCode({ token: link }, META)).rejects.toThrow(/pas pu partir/);
      expect((await db.select().from(SR).where(eq(SR.id, id)))[0]!.codesSent).toBe(0);
    } finally {
      await db.update(E).set({ email: "lea@test.local" }).where(eq(E.id, emp));
      await cancelSignature(A.ctx, id);
    }
  });

  it("lien mort (C16-180) : demande annulée ou lien remplacé, l'e-mail encore en file ne part pas", async () => {
    await deliverOutbox(A.org.id);
    const ask = async () => (await requestSignature(A.ctx, emp, "contrat", contractId)).id;
    const states = async (id: string) =>
      (await outbox("signature_demande")).filter((m) => m.signatureRequestId === id).map((m) => m.status);
    const cancelled = await ask();
    await cancelSignature(A.ctx, cancelled);
    const id = await ask();
    await resendSignature(A.ctx, id);
    try {
      expect(await deliverOutbox(A.org.id)).toEqual({ sent: 1, failed: 0 });
      expect(await states(cancelled)).toEqual(["echec"]);
      expect(await states(id)).toEqual(["echec", "envoye"]);
    } finally {
      await cancelSignature(A.ctx, id);
    }
  });

  it("accès arrêté (C16-182) : la relance par la boîte d'ALTAIR ne remplace pas le lien reçu", async () => {
    const O = schema.organizations,
      C = schema.integrationConnections;
    const id = (await requestSignature(A.ctx, emp, "contrat", contractId)).id;
    const p = await makeTenant("Plateforme");
    await db.update(O).set({ isTest: true }).where(eq(O.id, p.org.id));
    await connectPlatformMailbox(p.org.id);
    const box = (status: "error" | "connected") => db.update(C).set({ status }).where(eq(C.organizationId, A.org.id));
    const late = new Date(Date.now() + 4 * 86_400_000);
    try {
      await box("error");
      await accesArrete(A.org.id, true);
      expect(await runSignatureReminders(late, 10)).toEqual({ sent: 0 });
      await accesArrete(A.org.id, false);
      expect(await runSignatureReminders(late, 10)).toEqual({ sent: 1 });
    } finally {
      await box("connected");
      await db.delete(C).where(eq(C.organizationId, p.org.id));
      await accesArrete(A.org.id, false);
      await cancelSignature(A.ctx, id);
    }
  });

  it("relance refusée au dernier moment (C16-189) : le lien déjà reçu reste valable, rien n'est compté", async () => {
    await deliverOutbox(A.org.id);
    const SR = schema.signatureRequests;
    const id = (await requestSignature(A.ctx, emp, "contrat", contractId)).id;
    const link = tokenFrom((await outbox("signature_demande")).find((m) => m.signatureRequestId === id)!.text);
    const late = new Date(Date.now() + 4 * 86_400_000);
    // Limite de la boîte atteinte entre le contrôle et la mise en file : l'e-mail n'entre pas dans la file.
    await db.execute(sql`CREATE FUNCTION refuse_relance() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN IF NEW.kind = 'signature_relance' THEN RETURN NULL; END IF; RETURN NEW; END $$`);
    await db.execute(
      sql`CREATE TRIGGER refuse_relance BEFORE INSERT ON email_outbox FOR EACH ROW EXECUTE FUNCTION refuse_relance()`,
    );
    try {
      await expect(runSignatureReminders(late, 10)).rejects.toThrow(/en échec/);
      expect(await signatureView({ token: link }, META)).toMatchObject({ status: "en_attente" });
      expect((await db.select().from(SR).where(eq(SR.id, id)))[0]!.remindersSent).toBe(0);
    } finally {
      await db.execute(sql`DROP TRIGGER refuse_relance ON email_outbox`);
      await db.execute(sql`DROP FUNCTION refuse_relance()`);
    }
    expect(await runSignatureReminders(late, 10)).toEqual({ sent: 1 });
    await cancelSignature(A.ctx, id);
  });

  it("invitation (C16-181) : lien remplacé ou déjà utilisé, l'e-mail en file ne part pas", async () => {
    await deliverOutbox(A.org.id);
    await inviteMember(A.ctx, {
      email: "vieux.lien@test.local",
      name: "Vieux Lien",
      role: "manager",
      allEstablishments: true,
    });
    const [m] = await db
      .select({ id: schema.memberships.id })
      .from(schema.memberships)
      .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
      .where(eq(schema.users.email, "vieux.lien@test.local"));
    await resendInvite(A.ctx, m!.id);
    const mine = async () => (await outbox("invitation")).filter((m) => m.toEmail === "vieux.lien@test.local");
    expect(await mine()).toHaveLength(2);
    expect(await deliverOutbox(A.org.id)).toEqual({ sent: 1, failed: 0 });
    expect((await mine()).map((m) => m.status)).toEqual(["echec", "envoye"]);
    expect((await mine())[0]!.text).not.toContain("jeton");
  });

  it("code : des essais simultanés ne dépassent pas 5, chacun journalisé", async () => {
    const id = (
      await requestSignature(A.ctx, emp, "avertissement", contractId, {
        warningKind: "retard",
        rank: "1",
        date: future(-1),
        detail: "Essais simultanés",
      })
    ).id;
    await sendSignatureCode({ ctx: empCtx, id }, META);
    const code = await lastCode();
    const wrongs = Array.from({ length: 9 }, (_, i) => String((Number(code) + 1 + i) % 1_000_000).padStart(6, "0"));
    const results = await Promise.allSettled(
      wrongs.map((c) => signDocument({ ctx: empCtx, id }, { code: c, typedName: "Léa Fictive", consent: true }, META)),
    );
    const messages = results.map((r) => (r.status === "rejected" ? String((r.reason as Error).message) : "signé"));
    expect(messages.filter((m) => m.startsWith("Code erroné"))).toHaveLength(5);
    expect(messages.filter((m) => m === "Trop d'essais : demandez un nouveau code.")).toHaveLength(4);
    await expect(
      signDocument({ ctx: empCtx, id }, { code, typedName: "Léa Fictive", consent: true }, META),
    ).rejects.toThrow(/Trop d'essais/);
    const [row] = await db.select().from(schema.signatureRequests).where(eq(schema.signatureRequests.id, id));
    expect(row!.codeAttempts).toBe(5);
    expect(row!.events.filter((e) => e.event === "code_errone")).toHaveLength(5);
    await cancelSignature(A.ctx, id);
  });

  it("annulation ou refus concurrents d'une signature : la signature n'est jamais écrasée", async () => {
    // Simule une signature validée entre la lecture (en attente) et l'écriture de l'annulation ou du refus.
    const signedMeanwhile = (id: string) =>
      new Proxy(db, {
        get(target, prop) {
          if (prop === "transaction")
            return async (fn: Parameters<typeof db.transaction>[0]) => {
              await db
                .update(schema.signatureRequests)
                .set({ status: "signe", signedAt: new Date() })
                .where(eq(schema.signatureRequests.id, id));
              return target.transaction(fn);
            };
          const v = Reflect.get(target, prop, target);
          return typeof v === "function" ? v.bind(target) : v;
        },
      }) as typeof db;
    const statusOf = async (id: string) =>
      (
        await db
          .select({ s: schema.signatureRequests.status })
          .from(schema.signatureRequests)
          .where(eq(schema.signatureRequests.id, id))
      )[0]!.s;
    const opts = { warningKind: "retard", rank: "1", date: future(-1), detail: "Course" } as const;
    const a = (await requestSignature(A.ctx, emp, "avertissement", contractId, opts)).id;
    await expect(cancelSignature(A.ctx, a, signedMeanwhile(a))).rejects.toThrow(/en attente/);
    expect(await statusOf(a)).toBe("signe");
    const b = (await requestSignature(A.ctx, emp, "avertissement", contractId, opts)).id;
    const refusals = (await outbox("signature_refus")).length;
    await expect(refuseSignature({ ctx: empCtx, id: b }, "Non", META, signedMeanwhile(b))).rejects.toThrow(
      /plus en attente/,
    );
    expect(await statusOf(b)).toBe("signe");
    expect(await outbox("signature_refus")).toHaveLength(refusals); // aucun e-mail de refus envoyé
    const audit = await db.select().from(schema.auditLog).where(eq(schema.auditLog.organizationId, A.org.id));
    expect(
      audit.some(
        (x) =>
          (x.action === "signature.cancel" && JSON.stringify(x.after).includes(a)) ||
          (x.action === "signature.refuse" && JSON.stringify(x.after).includes(b)),
      ),
    ).toBe(false);
  });

  it("demande annulée par l'employeur pendant la signature : jamais annoncée « déjà signée » (C12-062)", async () => {
    const id = (
      await requestSignature(A.ctx, emp, "avertissement", contractId, {
        warningKind: "retard",
        rank: "1",
        date: future(-1),
        detail: "Annulée",
      })
    ).id;
    await sendSignatureCode({ ctx: empCtx, id }, META);
    const code = await lastCode();
    const annulee = new Proxy(db, {
      get(target, prop) {
        if (prop === "transaction")
          return async (fn: Parameters<typeof db.transaction>[0]) => {
            await cancelSignature(A.ctx, id);
            return target.transaction(fn);
          };
        const v = Reflect.get(target, prop, target);
        return typeof v === "function" ? v.bind(target) : v;
      },
    }) as typeof db;
    await expect(
      signDocument({ ctx: empCtx, id }, { code, typedName: "Léa Fictive", consent: true }, META, annulee),
    ).rejects.toThrow(/annulée ou refusée/);
  });

  it("désactiver l'envoi efface le mot de passe et bloque les envois", async () => {
    await disconnectMail(A.ctx);
    expect(await activeMailConfig(A.org.id)).toBeNull();
    expect((await getMailSettings(A.ctx)).hasPassword).toBe(false);
    await expect(requestSignature(A.ctx, emp, "contrat", contractId)).rejects.toThrow(/Activez/);
  });
});

describe("Un e-mail par accès salarié (v0.256)", () => {
  it("chaque accès ajouté envoie le lien de son application ; un accès déjà ouvert n'en renvoie pas", async () => {
    // Boîte d'envoi (re)branchée : un test précédent la débranche.
    await saveMailSettings(
      A.ctx,
      { address: "resto@gmail.com", senderName: "Courrier", appPassword: "abcd efgh ijkl mnop" },
      URL_,
    );
    const r = await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Cuisine",
      gender: "M",
      firstName: "Hugo",
      birthName: "Fictif",
      email: "hugo@test.local",
      contract: {
        kind: "cdi",
        startDate: "2026-01-05",
        position: "Commis",
        weeklyHours: "35",
        hourlyRateGross: "12,5",
      },
    });
    const hugoMails = async () => (await outbox("app_install")).filter((m) => m.toEmail === "hugo@test.local");
    await grantEmployeeAccess(A.ctx, r.id, db, ["planning"]);
    let mails = await hugoMails();
    expect(mails).toHaveLength(1);
    expect(mails[0]!.subject).toContain("ALTAIR Mon espace");
    expect(mails[0]!.text).toContain(`${URL_}/mon-planning`);
    expect(mails[0]!.text).toContain("Sur l'écran d'accueil");
    await setEmployeeAccessParts(A.ctx, r.id, ["planning", "haccp", "rh"]);
    mails = await hugoMails();
    expect(mails).toHaveLength(3);
    expect(mails.map((m) => m.subject).join(" | ")).toContain("ALTAIR HACCP");
    const rh = mails.find((m) => m.text.includes("« RH et planning »"))!;
    expect(rh.text).toContain(`${URL_}/planning`);
    expect(rh.text).toContain(`${URL_}/pointeuse`);
    // Mêmes accès enregistrés de nouveau, ou accès retiré : aucun nouvel e-mail.
    await setEmployeeAccessParts(A.ctx, r.id, ["planning", "haccp", "rh"]);
    await setEmployeeAccessParts(A.ctx, r.id, ["haccp"]);
    expect(await hugoMails()).toHaveLength(3);
  });
});
