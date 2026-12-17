import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { db, pool, schema } from "@/lib/db/pool";
import { createUser } from "@/lib/services/core/auth";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { saveEquipment } from "@/lib/services/haccp/haccp";
import { reportIssue } from "@/lib/services/compliance/maintenance";
import { addQuote, decideQuote, issueRepairs } from "@/lib/services/compliance/maintenance-repairs";
import {
  attachMailDocumentToIssue,
  beginGmailConnect,
  disconnectMailAccount,
  fileMailDocument,
  finishGmailConnect,
  getMailMessage,
  ignoreMailDocument,
  isGmailFlow,
  listInbox,
  listMailAccounts,
  listMailDocuments,
  runMailboxSyncs,
  syncMailAccount,
  verifyMailDocument,
} from "@/lib/services/core/mailbox";
import type { HttpFetcher } from "@/lib/services/account/google-account";
import type { GmailFetcher } from "@/lib/mail/gmail-api";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

const env = {
  ...process.env,
  GOOGLE_OAUTH_CLIENT_ID: "cid.apps.googleusercontent.com",
  GOOGLE_OAUTH_CLIENT_SECRET: "secret",
  APP_URL: "https://altair.test",
} as NodeJS.ProcessEnv;
const now = new Date("2026-12-10T10:00:00Z");
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string,
  est2: string,
  issue: string,
  manager: AccessContext,
  accountant: AccessContext,
  director2: AccessContext;

const json = (o: unknown, status = 200) => ({ ok: status < 300, status, json: async () => o });
const b64 = (b: Uint8Array | string) => Buffer.from(b).toString("base64url");
async function pdf(lines: string[]) {
  const doc = await PDFDocument.create();
  const page = doc.addPage();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  lines.forEach((t, i) => page.drawText(t, { x: 50, y: 780 - i * 18, size: 11, font }));
  return doc.save();
}
async function member(
  orgId: string,
  name: string,
  role: "manager" | "accountant" | "director",
  establishmentIds: string[] | null,
): Promise<AccessContext> {
  const userId = await createUser({ email: `${name}@test.local`, displayName: name, password: "MotDePasseTest-123" });
  const [m] = await db
    .insert(schema.memberships)
    .values({ userId, organizationId: orgId, role, allEstablishments: establishmentIds === null })
    .returning();
  if (establishmentIds)
    for (const e of establishmentIds)
      await db.insert(schema.membershipEstablishments).values({ membershipId: m!.id, establishmentId: e });
  return { userId, organizationId: orgId, role, establishmentIds };
}

/** Faux Google : échange du code et identité. */
const google =
  (scope: string, email = "resto@gmail.com"): HttpFetcher =>
  async (url) => {
    if (url.includes("/token")) return json({ access_token: "at-1", refresh_token: "rt-1", expires_in: 3600, scope });
    if (url.includes("userinfo")) return json({ email, email_verified: true });
    return json({});
  };

let invoicePdf: Uint8Array, attestPdf: Uint8Array;
const calls: string[] = [];
/** Fausse boîte Gmail : une facture, une attestation, une lettre d'information, un spam. */
const gmail: GmailFetcher = async (url) => {
  calls.push(url);
  if (url.includes("/messages?")) return json({ messages: [{ id: "g1" }, { id: "g2" }, { id: "g3" }, { id: "g4" }] });
  if (url.includes("/attachments/a1")) return json({ size: invoicePdf.length, data: b64(invoicePdf) });
  if (url.includes("/attachments/a2")) return json({ size: attestPdf.length, data: b64(attestPdf) });
  const id = url.match(/messages\/(g\d)/)?.[1];
  const h = (from: string, subject: string) => [
    { name: "From", value: from },
    { name: "Subject", value: subject },
  ];
  if (id === "g1")
    return json({
      id,
      threadId: "t1",
      labelIds: ["INBOX"],
      internalDate: String(Date.parse("2026-12-09T08:00:00Z")),
      snippet: "Veuillez trouver votre facture",
      payload: {
        mimeType: "multipart/mixed",
        headers: h("Froid Services <compta@froidservices.fr>", "Votre facture F-2026-001"),
        parts: [
          {
            partId: "0",
            mimeType: "text/plain",
            body: { data: b64("Bonjour, veuillez trouver la facture de la réparation.") },
          },
          {
            partId: "1",
            mimeType: "application/pdf",
            filename: "F-2026-001.pdf",
            body: { attachmentId: "a1", size: invoicePdf.length },
          },
          { partId: "2", mimeType: "image/png", filename: "logo.png", body: { attachmentId: "logo", size: 3000 } },
        ],
      },
    });
  if (id === "g2")
    return json({
      id,
      labelIds: ["INBOX"],
      internalDate: String(Date.parse("2026-12-09T09:00:00Z")),
      payload: {
        mimeType: "multipart/mixed",
        headers: h("Sécurité Incendie <contact@si.fr>", "Passage du 08/12"),
        parts: [
          { partId: "0", mimeType: "text/html", body: { data: b64("<p>Bonjour, voici le rapport.</p>") } },
          {
            partId: "1",
            mimeType: "application/pdf",
            filename: "Rapport de verification extincteurs.pdf",
            body: { attachmentId: "a2", size: attestPdf.length },
          },
        ],
      },
    });
  if (id === "g3")
    return json({
      id,
      labelIds: ["INBOX", "CATEGORY_PROMOTIONS"],
      internalDate: String(Date.parse("2026-12-09T10:00:00Z")),
      payload: {
        mimeType: "text/plain",
        headers: h("Metro <news@metro.fr>", "Les promos de la semaine"),
        body: { data: b64("Nos promotions") },
      },
    });
  if (id === "g4")
    return json({
      id,
      labelIds: ["SPAM"],
      internalDate: String(Date.parse("2026-12-09T11:00:00Z")),
      payload: { mimeType: "text/plain", headers: h("x <x@x.x>", "Facture urgente"), body: { data: b64("spam") } },
    });
  return json({}, 404);
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Courrier");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Courrier SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot" })).id;
  manager = await member(A.org.id, "gerant", "manager", [est2]);
  accountant = await member(A.org.id, "compta", "accountant", null);
  director2 = await member(A.org.id, "directeur2", "director", [est2]);
  const fridge = (
    await saveEquipment(A.ctx, null, {
      establishmentId: est,
      name: "Chambre froide",
      kind: "chambre_positive",
      tempMin: "0",
      tempMax: "4",
    })
  ).id;
  issue = (await reportIssue(A.ctx, { equipmentId: fridge, title: "Ne refroidit plus", severity: "bloquant" }, null))
    .id;
  const q = await addQuote(A.ctx, { issueId: issue, repairer: "Froid Services", amountHt: "100,00" }, null, now);
  await decideQuote(A.ctx, { id: q.id, decision: "valide" }, now);
  await db.insert(schema.pennylaneRecords).values({
    organizationId: A.org.id,
    establishmentId: est,
    kind: "supplier_invoice",
    externalId: "pl-1",
    number: "F-2026-001",
    thirdParty: "Froid Services",
    date: "2026-12-05",
    amount: "120.00",
    raw: {},
  });
  invoicePdf = await pdf([
    "Froid Services",
    "Facture N° F-2026-001",
    "Date : 05/12/2026",
    "Réparation chambre froide",
    "Total HT 100,00",
    "Total TVA 20,00",
    "Total TTC 120,00",
  ]);
  attestPdf = await pdf([
    "Sécurité Incendie",
    "Rapport de vérification des extincteurs",
    "Date : 08/12/2026",
    "Prochaine vérification : 12/2027",
  ]);
});
afterAll(async () => {
  await pool.end();
});

describe("ALTAIR Mail : boîte Gmail reliée, factures reçues", () => {
  let accountId: string;
  it("connexion OAuth : lecture Gmail demandée, retour reconnu, droit exigé", async () => {
    await expect(beginGmailConnect(manager, null, now, env)).rejects.toThrow(PermissionDeniedError);
    await expect(beginGmailConnect(director2, null, now, env)).rejects.toThrow(/Choisissez l'établissement/);
    const { url, cookie } = await beginGmailConnect(A.ctx, null, now, env);
    const u = new URL(url);
    expect(u.searchParams.get("scope")).toBe("openid email https://www.googleapis.com/auth/gmail.readonly");
    expect(u.searchParams.get("redirect_uri")).toBe("https://altair.test/connect/oauth/google/retour");
    const state = u.searchParams.get("state")!;
    expect(isGmailFlow(cookie, state)).toBe(true);
    expect(isGmailFlow(cookie, "autre")).toBe(false);
    // Lecture des e-mails non cochée chez Google : rien n'est enregistré.
    await expect(
      finishGmailConnect(A.ctx, { code: "c", state }, cookie, db, google("openid email"), now, env),
    ).rejects.toThrow(/Afficher vos e-mails/);
    const r = await finishGmailConnect(
      A.ctx,
      { code: "c", state },
      cookie,
      db,
      google("openid email https://www.googleapis.com/auth/gmail.readonly"),
      now,
      env,
    );
    expect(r.email).toBe("resto@gmail.com");
    accountId = r.id;
    const [row] = await db.select().from(schema.mailAccounts).where(eq(schema.mailAccounts.id, r.id));
    expect(row!.secretEnc).not.toContain("at-1");
    expect(row!.establishmentId).toBeNull();
    // Boîte de toute l'organisation : invisible pour un gérant limité à un établissement et pour une autre organisation.
    expect(await listMailAccounts(manager)).toHaveLength(0);
    expect(await listMailAccounts(director2)).toHaveLength(0);
    expect(await listMailAccounts(B.ctx)).toHaveLength(0);
    expect(await listMailAccounts(accountant)).toHaveLength(1);
  });

  it("lecture : tri, pièces lues, rapprochement Pennylane et panne, direction prévenue, sans doublon", async () => {
    const r = await syncMailAccount(accountId, { dbx: db, gmail, now, env });
    expect(r).toEqual({ messages: 3, documents: 2, invoices: 1 });
    expect(calls.some((c) => c.includes("logo"))).toBe(false); // logo jamais téléchargé
    const inbox = await listInbox(A.ctx);
    expect(inbox.rows.map((m) => [m.subject, m.category])).toEqual([
      ["Les promos de la semaine", "autre"],
      ["Passage du 08/12", "attestation"],
      ["Votre facture F-2026-001", "facture"],
    ]);
    expect(inbox.unread).toBe(3);
    const docs = await listMailDocuments(A.ctx, { status: "a_verifier" });
    const inv = docs.find((d) => d.kind === "facture")!;
    expect(inv).toMatchObject({
      invoiceNumber: "F-2026-001",
      invoiceDate: "2026-12-05",
      amountHt: "100.0000",
      amountTtc: "120.0000",
      establishmentId: est,
      pennylaneNumber: "F-2026-001",
      suggestedIssueId: issue,
    });
    expect(inv.matchReason).toMatch(/déjà dans Pennylane \(même numéro\).*panne en attente/);
    expect(docs.find((d) => d.kind === "attestation")!.fileName).toBe("Rapport de verification extincteurs.pdf");
    const bell = await db
      .select()
      .from(schema.notifications)
      .where(and(eq(schema.notifications.userId, A.userId), eq(schema.notifications.kind, "facture_recue")));
    expect(bell).toHaveLength(1);
    expect(bell[0]!.title).toBe("Facture reçue : Froid Services");
    expect(
      await db
        .select()
        .from(schema.notifications)
        .where(and(eq(schema.notifications.userId, accountant.userId), eq(schema.notifications.kind, "document_recu"))),
    ).toHaveLength(1);
    expect(
      (await db.select().from(schema.notifications).where(eq(schema.notifications.userId, manager.userId))).filter(
        (n) => ["facture_recue", "document_recu"].includes(n.kind),
      ),
    ).toHaveLength(0);
    expect(
      (await db.select().from(schema.notifications).where(eq(schema.notifications.userId, director2.userId))).filter(
        (n) => ["facture_recue", "document_recu"].includes(n.kind),
      ),
    ).toHaveLength(0);
    // Deuxième lecture : aucun doublon, rien de retéléchargé.
    calls.length = 0;
    expect(await syncMailAccount(accountId, { dbx: db, gmail, now, env })).toEqual({
      messages: 0,
      documents: 0,
      invoices: 0,
    });
    expect(calls.filter((c) => c.includes("/messages/"))).toHaveLength(1); // g4 (spam) relu, jamais gardé
    // Ouvrir un e-mail le marque lu dans ALTAIR.
    const m = await getMailMessage(A.ctx, inbox.rows[2]!.id, db, now);
    expect(m.documents).toHaveLength(1);
    expect((await listInbox(A.ctx)).unread).toBe(2);
    await expect(getMailMessage(B.ctx, m.id)).rejects.toThrow(/introuvable/);
  });

  it("vérifier, rattacher à la panne, classer l'attestation dans Documents, ignorer", async () => {
    const docs = await listMailDocuments(A.ctx, {});
    const inv = docs.find((d) => d.kind === "facture")!,
      att = docs.find((d) => d.kind === "attestation")!;
    await expect(
      verifyMailDocument(manager, inv.id, { establishmentId: est, kind: "facture", amountTtc: "120" }),
    ).rejects.toThrow();
    await expect(
      verifyMailDocument(A.ctx, inv.id, { establishmentId: est, kind: "facture", amountTtc: "abc" }),
    ).rejects.toThrow(/Montant invalide/);
    const m = await verifyMailDocument(
      A.ctx,
      inv.id,
      {
        establishmentId: est,
        kind: "facture",
        supplierName: "Froid Services",
        invoiceNumber: "F-2026-001",
        invoiceDate: "2026-12-05",
        amountHt: "100,00",
        amountTtc: "120,00",
      },
      db,
      now,
    );
    expect(m.pennylaneRecordId).not.toBeNull();
    await attachMailDocumentToIssue(A.ctx, inv.id, issue, db, now);
    const rep = await issueRepairs(A.ctx, issue);
    expect(rep.invoices.find((i) => !i.cancelledAt)).toMatchObject({
      source: "document",
      amountHt: "100.0000",
      invoiceNumber: "F-2026-001",
    });
    await expect(attachMailDocumentToIssue(A.ctx, inv.id, issue, db, now)).rejects.toThrow(/déjà rattachée/);
    const filed = await fileMailDocument(A.ctx, att.id, {
      establishmentId: est,
      category: "controle",
      title: "Vérification des extincteurs",
      expiresOn: "2027-12-08",
    });
    const [bd] = await db.select().from(schema.businessDocuments).where(eq(schema.businessDocuments.id, filed.id));
    expect(bd).toMatchObject({
      category: "controle",
      party: "Sécurité Incendie",
      expiresOn: "2027-12-08",
      mime: "application/pdf",
    });
    expect((await listMailDocuments(A.ctx, { status: "classee" })).map((d) => d.kind).sort()).toEqual([
      "attestation",
      "facture",
    ]);
    await ignoreMailDocument(A.ctx, att.id);
    expect(await listMailDocuments(A.ctx, { status: "ignoree" })).toHaveLength(1);
    const audits = await db
      .select({ a: schema.auditLog.action })
      .from(schema.auditLog)
      .where(eq(schema.auditLog.organizationId, A.org.id));
    expect(audits.map((x) => x.a)).toEqual(
      expect.arrayContaining([
        "mail.account_connect",
        "mail.sync",
        "mail.document_verify",
        "mail.document_attach_issue",
        "mail.document_file",
        "mail.document_ignore",
      ]),
    );
  });

  it("accès retiré chez Google : boîte en échec, direction prévenue une fois, plus lue automatiquement", async () => {
    const later = new Date(now.getTime() + 8 * 86_400_000);
    const revoked: HttpFetcher = async () => json({ error: "invalid_grant" }, 400);
    await expect(syncMailAccount(accountId, { dbx: db, gmail, http: revoked, now: later, env })).rejects.toThrow(
      /reliez-la à nouveau/,
    );
    await expect(syncMailAccount(accountId, { dbx: db, gmail, http: revoked, now: later, env })).rejects.toThrow();
    const [a] = await db.select().from(schema.mailAccounts).where(eq(schema.mailAccounts.id, accountId));
    expect(a).toMatchObject({ status: "error", nextSyncAt: null });
    expect(
      await db
        .select()
        .from(schema.notifications)
        .where(and(eq(schema.notifications.userId, A.userId), eq(schema.notifications.kind, "boite_mail_erreur"))),
    ).toHaveLength(1);
    expect(await runMailboxSyncs(later, db, env)).toEqual({ ok: 0, failed: 0 });
  });

  it("déconnexion : boîte, e-mails et pièces effacés, copies classées gardées", async () => {
    await expect(disconnectMailAccount(manager, accountId)).rejects.toThrow(PermissionDeniedError);
    await expect(disconnectMailAccount(director2, accountId)).rejects.toThrow(/introuvable/);
    const revokes: string[] = [];
    const r = await disconnectMailAccount(A.ctx, accountId, db, async (url) => {
      revokes.push(url);
      return json({});
    });
    expect(r).toEqual({ email: "resto@gmail.com", messagesDeleted: 3 });
    expect(revokes[0]).toMatch(/revoke/);
    expect(await db.select().from(schema.mailMessages)).toHaveLength(0);
    expect(await db.select().from(schema.mailDocuments)).toHaveLength(0);
    expect(
      await db.select().from(schema.businessDocuments).where(eq(schema.businessDocuments.organizationId, A.org.id)),
    ).toHaveLength(1);
  });

  it("droits : sans mail.view rien n'est lisible", async () => {
    const staff: AccessContext = { ...A.ctx, role: "staff" };
    await expect(listInbox(staff)).rejects.toThrow(PermissionDeniedError);
  });

  it("réponse Gmail illisible : erreur visible, curseur conservé et reprise replanifiée", async () => {
    const { url, cookie } = await beginGmailConnect(A.ctx, est, now, env);
    const state = new URL(url).searchParams.get("state");
    const { id } = await finishGmailConnect(
      A.ctx,
      { code: "c", state },
      cookie,
      db,
      google("openid email https://www.googleapis.com/auth/gmail.readonly", "reprise@gmail.com"),
      now,
      env,
    );
    const cursorMs = String(now.getTime() - 3_600_000);
    await db.update(schema.mailAccounts).set({ cursorMs }).where(eq(schema.mailAccounts.id, id));

    await expect(syncMailAccount(id, { dbx: db, gmail: async () => json(null), now, env })).rejects.toMatchObject({
      code: "retryable",
    });
    const [failed] = await db.select().from(schema.mailAccounts).where(eq(schema.mailAccounts.id, id));
    expect(failed).toMatchObject({
      status: "error",
      cursorMs,
      consecutiveFailures: 1,
      lastError: expect.stringMatching(/illisible/),
      nextSyncAt: expect.any(Date),
    });

    await expect(
      syncMailAccount(id, { dbx: db, gmail: async () => json({ resultSizeEstimate: 0 }), now, env }),
    ).resolves.toEqual({ messages: 0, documents: 0, invoices: 0 });
    const [recovered] = await db.select().from(schema.mailAccounts).where(eq(schema.mailAccounts.id, id));
    expect(recovered).toMatchObject({ status: "connected", cursorMs, consecutiveFailures: 0, lastError: null });
  });
});
