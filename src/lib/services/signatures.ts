/**
 * Signature électronique des documents RH (lot 4, étape 6) — signature électronique simple :
 * 1. la direction envoie un document généré (contrat, avenant, courrier) : il est figé (PDF + empreinte SHA-256) ;
 * 2. le salarié reçoit un lien personnel par e-mail (seul le SHA-256 du jeton est stocké), ou signe depuis son espace ;
 * 3. il lit le document, reçoit un code à usage unique à la même adresse, saisit le code et son nom, consent ;
 * 4. ALTAIR scelle le PDF (mention sur chaque page + certificat), le range sur sa fiche et l'envoie aux deux parties.
 * Chaque étape est horodatée dans le journal de preuve de la demande et dans l'audit.
 */
import { randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { and, desc, eq, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { HR_DOC_LABELS, type HrDocKind } from "@/lib/team/documents";
import { fileSensitivity } from "@/lib/team/file-rules";
import { sealSignedPdf, sha256 } from "@/lib/documents/sign";
import { signatureCodeMail, signatureDoneMail, signatureRefusedMail, signatureRequestMail } from "@/lib/mail/messages";
import { writeAudit } from "./audit";
import { hashToken } from "./auth";
import { requireEstablishment } from "./scope";
import { generateHrDocument, type DocOptions } from "./hr-documents";
import { activeMailConfig, enqueueMail, type MailConfig } from "./mail";

export class SignatureError extends Error {}

/** Documents que le salarié signe (l'attestation et le certificat ne portent que la signature de l'employeur). */
export const SIGNABLE_KINDS: readonly HrDocKind[] = ["contrat", "avenant", "avertissement", "fin_essai", "renouvellement_essai"];
export const SIGNATURE_STATUS_LABEL: Record<string, string> = { en_attente: "En attente de signature", signe: "Signé", refuse: "Refusé", annule: "Annulé" };
export const LINK_DAYS = 14;
const CODE_MINUTES = 15, MAX_CODES = 5, MAX_ATTEMPTS = 5;

type Row = typeof schema.signatureRequests.$inferSelect;
type Meta = { ip: string | null; userAgent: string | null };
/** Accès du signataire : par le lien reçu (jeton) ou depuis son espace salarié (session). */
export type Locator = { token: string } | { ctx: AccessContext; id: string };

const isUuid = (v: string) => z.string().uuid().safeParse(v).success;
const event = (name: string, meta?: Partial<Meta>) => ({ at: new Date().toISOString(), event: name, ip: meta?.ip ?? null, ua: meta?.userAgent?.slice(0, 200) ?? null });
const maskEmail = (e: string) => e.replace(/^(.)(.*)(.@.*)$/, (_m, a: string, b: string, c: string) => `${a}${"•".repeat(Math.min(b.length, 6))}${c}`);
/** Ajoute un événement au journal de preuve sans réécrire le tableau lu plus tôt (pas de perte en cas d'accès simultanés). */
const appendEvent = (ev: ReturnType<typeof event>) => sql`${schema.signatureRequests.events} || ${JSON.stringify([ev])}::jsonb`;
const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z]+/g, " ").trim();

async function requireMail(organizationId: string, dbx: DB): Promise<MailConfig> {
  const cfg = await activeMailConfig(organizationId, dbx);
  if (!cfg) throw new SignatureError("Activez d'abord l'envoi d'e-mails (Équipe › E-mails et signature).");
  return cfg;
}

async function employeeOf(r: Row, dbx: DB) {
  const [e] = await dbx.select().from(schema.employees).where(eq(schema.employees.id, r.employeeId));
  const [o] = await dbx.select({ name: schema.organizations.name }).from(schema.organizations).where(eq(schema.organizations.id, r.organizationId));
  return { e: e!, organization: o?.name ?? "" };
}

/* ── Côté direction ───────────────────────────────────────────────────── */

/** Génère le document, le fige et envoie le lien de signature au salarié. Une demande en attente pour le même document est annulée. */
export async function requestSignature(ctx: AccessContext, employeeId: string, kind: HrDocKind, contractId: string | null, options: DocOptions = {}, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  if (!SIGNABLE_KINDS.includes(kind)) throw new SignatureError("Ce document ne se signe pas par le salarié.");
  const cfg = await requireMail(ctx.organizationId, dbx);
  const doc = await generateHrDocument(ctx, employeeId, kind, contractId, dbx, options);
  if (!doc.info.email) throw new SignatureError("Renseignez d'abord l'e-mail du salarié sur sa fiche.");
  const email = doc.info.email.trim().toLowerCase();
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + LINK_DAYS * 86_400_000);
  const [org] = await dbx.select({ name: schema.organizations.name }).from(schema.organizations).where(eq(schema.organizations.id, ctx.organizationId));
  const id = await dbx.transaction(async (tx) => {
    const prior = await tx.select({ id: schema.signatureRequests.id, events: schema.signatureRequests.events }).from(schema.signatureRequests)
      .where(and(eq(schema.signatureRequests.organizationId, ctx.organizationId), eq(schema.signatureRequests.employeeId, employeeId), eq(schema.signatureRequests.kind, kind), eq(schema.signatureRequests.status, "en_attente")));
    for (const p of prior) {
      const [row] = await tx.select({ contractId: schema.signatureRequests.contractId }).from(schema.signatureRequests).where(eq(schema.signatureRequests.id, p.id));
      if ((row?.contractId ?? null) === contractId || !["contrat", "avenant"].includes(kind)) {
        await tx.update(schema.signatureRequests).set({ status: "annule", events: [...p.events, event("annulation")] }).where(eq(schema.signatureRequests.id, p.id));
      }
    }
    const [r] = await tx.insert(schema.signatureRequests).values({
      organizationId: ctx.organizationId, establishmentId: doc.info.establishmentId, employeeId, kind, contractId, title: doc.info.title, fileName: doc.fileName,
      documentPdf: Buffer.from(doc.bytes), documentSha256: sha256(doc.bytes), signerEmail: email, employerName: `${doc.info.companyName}, représentée par ${doc.info.representative}`,
      tokenHash: hashToken(token), expiresAt, events: [event("envoi")], createdBy: ctx.userId,
    }).returning({ id: schema.signatureRequests.id });
    const m = signatureRequestMail({ firstName: doc.info.firstName, title: HR_DOC_LABELS[kind], organization: doc.info.companyName || org?.name || "", link: `${cfg.appUrl}/signer#jeton=${token}`, expiresAt, sender: cfg.senderName });
    await enqueueMail(tx, ctx.organizationId, { kind: "signature_demande", to: email, ...m, signatureRequestId: r!.id }, cfg);
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "signature.request", entityType: "employee", entityId: employeeId, after: { id: r!.id, kind, contractId, sha256: sha256(doc.bytes) } });
    return r!.id;
  });
  return { id };
}

async function loadForManager(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new SignatureError("Demande introuvable.");
  const [r] = await dbx.select().from(schema.signatureRequests).where(and(eq(schema.signatureRequests.id, id), eq(schema.signatureRequests.organizationId, ctx.organizationId)));
  if (!r) throw new SignatureError("Demande introuvable.");
  await requireEstablishment(ctx, r.establishmentId, dbx);
  return r;
}

const listColumns = {
  id: schema.signatureRequests.id, kind: schema.signatureRequests.kind, title: schema.signatureRequests.title, status: schema.signatureRequests.status,
  signerEmail: schema.signatureRequests.signerEmail, expiresAt: schema.signatureRequests.expiresAt, signedAt: schema.signatureRequests.signedAt,
  refusalNote: schema.signatureRequests.refusalNote, createdAt: schema.signatureRequests.createdAt, events: schema.signatureRequests.events,
};

export async function listSignatures(ctx: AccessContext, employeeId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.view");
  if (!isUuid(employeeId)) return [];
  const [e] = await dbx.select({ est: schema.employees.establishmentId }).from(schema.employees).where(and(eq(schema.employees.id, employeeId), eq(schema.employees.organizationId, ctx.organizationId)));
  if (!e) return [];
  await requireEstablishment(ctx, e.est, dbx);
  return dbx.select(listColumns).from(schema.signatureRequests)
    .where(and(eq(schema.signatureRequests.organizationId, ctx.organizationId), eq(schema.signatureRequests.employeeId, employeeId))).orderBy(desc(schema.signatureRequests.createdAt)).limit(30);
}

export async function cancelSignature(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  const r = await loadForManager(ctx, id, dbx);
  if (r.status !== "en_attente") throw new SignatureError("Seule une demande en attente peut être annulée.");
  await dbx.transaction(async (tx) => {
    // Garde sur le statut : une signature validée entre-temps n'est jamais écrasée par l'annulation.
    const [done] = await tx.update(schema.signatureRequests).set({ status: "annule", codeHash: null, events: appendEvent(event("annulation")) })
      .where(and(eq(schema.signatureRequests.id, r.id), eq(schema.signatureRequests.status, "en_attente"))).returning({ id: schema.signatureRequests.id });
    if (!done) throw new SignatureError("Seule une demande en attente peut être annulée.");
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "signature.cancel", entityType: "employee", entityId: r.employeeId, after: { id: r.id } });
  });
}

/** Nouveau lien (l'ancien ne fonctionne plus), valable 14 jours. */
export async function resendSignature(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  const r = await loadForManager(ctx, id, dbx);
  if (r.status !== "en_attente") throw new SignatureError("Cette demande n'est plus en attente.");
  const cfg = await requireMail(ctx.organizationId, dbx);
  const { e, organization } = await employeeOf(r, dbx);
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + LINK_DAYS * 86_400_000);
  await dbx.transaction(async (tx) => {
    await tx.update(schema.signatureRequests).set({ tokenHash: hashToken(token), expiresAt, codeHash: null, codesSent: 0, codeAttempts: 0, events: [...r.events, event("renvoi")] }).where(eq(schema.signatureRequests.id, r.id));
    const m = signatureRequestMail({ firstName: e.firstName, title: HR_DOC_LABELS[r.kind as HrDocKind] ?? r.title, organization, link: `${cfg.appUrl}/signer#jeton=${token}`, expiresAt, sender: cfg.senderName });
    await enqueueMail(tx, ctx.organizationId, { kind: "signature_demande", to: r.signerEmail, ...m, signatureRequestId: r.id }, cfg);
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "signature.resend", entityType: "employee", entityId: r.employeeId, after: { id: r.id } });
  });
}

/** Catégorie du fichier salarié qui reçoit l'exemplaire signé (et donc son niveau de sensibilité, ADR-096). */
export const signatureFileCategory = (kind: string) => (kind === "contrat" || kind === "avenant" ? "contrat" : "autre");

/**
 * PDF pour la direction : le document signé s'il existe, sinon le document envoyé. Mêmes octets que le fichier salarié
 * (catégorie « contrat » pour un contrat ou un avenant, « confidentiel ») : le téléchargement est inscrit dans file_downloads
 * comme par /fichiers/[id], avant de rendre les octets.
 */
export async function signaturePdfForManager(ctx: AccessContext, id: string, opts: { ip?: string | null } = {}, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.view");
  const r = await loadForManager(ctx, id, dbx);
  const signed = r.status === "signe" && r.signedPdf;
  const bytes = signed ? r.signedPdf! : r.documentPdf;
  const fileName = signed ? r.fileName.replace(/\.pdf$/, "-signe.pdf") : r.fileName;
  const sensitivity = fileSensitivity(signatureFileCategory(r.kind));
  if (sensitivity !== "normal") {
    await dbx.insert(schema.fileDownloads).values({ organizationId: ctx.organizationId, userId: ctx.userId, source: "signature_request", entityId: r.id, fileName,
      sha256: signed ? r.signedSha256 : r.documentSha256, sensitivity, disposition: "inline", ip: opts.ip ?? null });
  }
  return { bytes: new Uint8Array(bytes), fileName };
}

/* ── Côté salarié ─────────────────────────────────────────────────────── */

/** Documents à signer et signés du salarié connecté (espace salarié). */
export async function mySignatures(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "self.view");
  const rows = await dbx.select({ ...listColumns, userId: schema.employees.userId }).from(schema.signatureRequests)
    .innerJoin(schema.employees, eq(schema.employees.id, schema.signatureRequests.employeeId))
    .where(and(eq(schema.signatureRequests.organizationId, ctx.organizationId), eq(schema.employees.userId, ctx.userId)))
    .orderBy(desc(schema.signatureRequests.createdAt)).limit(30);
  return rows.filter((r) => r.status === "en_attente" || r.status === "signe");
}

async function resolve(loc: Locator, dbx: DB): Promise<Row> {
  let r: Row | undefined;
  if ("token" in loc) {
    if (!loc.token || loc.token.length > 256) throw new SignatureError("Lien invalide.");
    [r] = await dbx.select().from(schema.signatureRequests).where(eq(schema.signatureRequests.tokenHash, hashToken(loc.token))).limit(1);
    if (!r) throw new SignatureError("Ce lien n'est plus valable. Demandez-en un nouveau à votre responsable.");
  } else {
    assertPermission(loc.ctx, "self.view");
    if (!isUuid(loc.id)) throw new SignatureError("Document introuvable.");
    const [x] = await dbx.select({ r: schema.signatureRequests, userId: schema.employees.userId }).from(schema.signatureRequests)
      .innerJoin(schema.employees, eq(schema.employees.id, schema.signatureRequests.employeeId))
      .where(and(eq(schema.signatureRequests.id, loc.id), eq(schema.signatureRequests.organizationId, loc.ctx.organizationId)));
    if (!x || x.userId !== loc.ctx.userId) throw new SignatureError("Document introuvable.");
    r = x.r;
  }
  return r;
}

function assertOpen(r: Row) {
  if (r.status === "signe") throw new SignatureError("Ce document est déjà signé.");
  if (r.status !== "en_attente") throw new SignatureError("Cette demande de signature a été annulée ou refusée.");
  if (r.expiresAt < new Date()) throw new SignatureError("Ce lien a expiré. Demandez-en un nouveau à votre responsable.");
}

async function addEvent(r: Row, name: string, meta: Meta, dbx: DB, once = false) {
  if (once && r.events.some((e) => e.event === name)) return;
  await dbx.update(schema.signatureRequests).set({ events: [...r.events, event(name, meta)] }).where(eq(schema.signatureRequests.id, r.id));
}

export async function signatureView(loc: Locator, meta: Meta, dbx: DB = defaultDb) {
  let r: Row;
  try { r = await resolve(loc, dbx); } catch { return null; }
  if (r.status === "en_attente" && r.expiresAt > new Date()) await addEvent(r, "ouverture", meta, dbx, true);
  const { e, organization } = await employeeOf(r, dbx);
  return {
    title: r.title, kind: r.kind, organization, firstName: e.firstName, fullName: `${e.firstName} ${e.lastName}`, email: maskEmail(r.signerEmail),
    status: r.expiresAt < new Date() && r.status === "en_attente" ? "expire" : r.status, signedAt: r.signedAt, expiresAt: r.expiresAt,
    codeSent: !!r.codeHash && !!r.codeExpiresAt && r.codeExpiresAt > new Date(),
  };
}

/** Document à lire (ou exemplaire signé). */
export async function signatureDocument(loc: Locator, meta: Meta, dbx: DB = defaultDb) {
  const r = await resolve(loc, dbx);
  if (r.status === "signe" && r.signedPdf) return { bytes: new Uint8Array(r.signedPdf), fileName: r.fileName.replace(/\.pdf$/, "-signe.pdf") };
  assertOpen(r);
  await addEvent(r, "lecture", meta, dbx, true);
  return { bytes: new Uint8Array(r.documentPdf), fileName: r.fileName };
}

/** Envoie un code à 6 chiffres à l'adresse du signataire (15 minutes, 5 codes au plus, un par minute). */
export async function sendSignatureCode(loc: Locator, meta: Meta, dbx: DB = defaultDb) {
  const r = await resolve(loc, dbx);
  assertOpen(r);
  if (r.codesSent >= MAX_CODES) throw new SignatureError("Trop de codes demandés : demandez un nouveau lien à votre responsable.");
  if (r.codeSentAt && Date.now() - r.codeSentAt.getTime() < 60_000) throw new SignatureError("Un code vient d'être envoyé : patientez une minute avant d'en demander un autre.");
  const cfg = await activeMailConfig(r.organizationId, dbx);
  if (!cfg) throw new SignatureError("L'envoi d'e-mails est momentanément indisponible. Réessayez plus tard.");
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  await dbx.transaction(async (tx) => {
    await tx.update(schema.signatureRequests).set({ codeHash: hashToken(`${r.id}:${code}`), codeExpiresAt: new Date(Date.now() + CODE_MINUTES * 60_000), codeSentAt: new Date(), codesSent: r.codesSent + 1, codeAttempts: 0, events: [...r.events, event("code_envoye", meta)] })
      .where(eq(schema.signatureRequests.id, r.id));
    await enqueueMail(tx, r.organizationId, { kind: "signature_code", to: r.signerEmail, ...signatureCodeMail({ code, title: r.title, sender: cfg.senderName }), signatureRequestId: r.id }, cfg);
  });
  return { organizationId: r.organizationId, email: maskEmail(r.signerEmail) };
}

export const signInputSchema = z.object({
  code: z.string().trim().regex(/^\d{6}$/, "Le code compte 6 chiffres."),
  typedName: z.string().trim().min(3, "Saisissez vos nom et prénom.").max(120),
  consent: z.boolean().refine((v) => v, "Cochez la case pour confirmer votre accord."),
});

/** Vérifie le code, scelle le PDF, le range sur la fiche et envoie l'exemplaire signé aux deux parties. */
export async function signDocument(loc: Locator, input: z.input<typeof signInputSchema>, meta: Meta, dbx: DB = defaultDb) {
  const v = signInputSchema.parse(input);
  const r = await resolve(loc, dbx);
  assertOpen(r);
  if (!r.codeHash || !r.codeExpiresAt || r.codeExpiresAt < new Date()) throw new SignatureError("Code expiré : demandez un nouveau code.");
  if (r.codeAttempts >= MAX_ATTEMPTS) throw new SignatureError("Trop d'essais : demandez un nouveau code.");
  // L'essai est réservé de façon atomique AVANT la comparaison : des envois simultanés ne peuvent pas dépasser MAX_ATTEMPTS
  // (garde sur le compteur, le statut et le code en cours, qu'un nouveau code remet à zéro).
  const sr = schema.signatureRequests;
  const sameCode = and(eq(sr.id, r.id), eq(sr.status, "en_attente"), eq(sr.codeHash, r.codeHash));
  const [slot] = await dbx.update(sr).set({ codeAttempts: sql`${sr.codeAttempts} + 1` })
    .where(and(sameCode, lt(sr.codeAttempts, MAX_ATTEMPTS))).returning({ attempts: sr.codeAttempts });
  if (!slot) throw new SignatureError("Trop d'essais : demandez un nouveau code.");
  const expected = Buffer.from(r.codeHash, "hex"), given = Buffer.from(hashToken(`${r.id}:${v.code}`), "hex");
  if (!timingSafeEqual(expected, given)) {
    await dbx.update(sr).set({ events: appendEvent(event("code_errone", meta)) }).where(eq(sr.id, r.id));
    throw new SignatureError(slot.attempts >= MAX_ATTEMPTS ? "Code erroné. Trop d'essais : demandez un nouveau code." : "Code erroné.");
  }
  const { e, organization } = await employeeOf(r, dbx);
  const typed = norm(v.typedName), last = norm(e.lastName), first = norm(e.firstName);
  if (!typed.includes(last) || !typed.includes(first)) {
    // Bon code mais nom mal saisi : l'essai n'est pas compté comme une erreur de code.
    await dbx.update(sr).set({ codeAttempts: sql`greatest(${sr.codeAttempts} - 1, 0)` }).where(sameCode);
    throw new SignatureError(`Saisissez vos nom et prénom tels qu'ils figurent sur le document (${e.firstName} ${e.lastName}).`);
  }
  const signedAt = new Date();
  const events = [...r.events, event("signature", meta)];
  const sealed = await sealSignedPdf(new Uint8Array(r.documentPdf), {
    requestId: r.id, title: r.title, originalSha256: r.documentSha256, issuer: r.employerName, sentAt: r.createdAt,
    signer: { name: `${e.firstName} ${e.lastName}`, typedName: v.typedName, email: r.signerEmail }, signedAt, ip: meta.ip, userAgent: meta.userAgent, events,
  });
  const signedSha = sha256(sealed);
  const cfg = await activeMailConfig(r.organizationId, dbx);
  await dbx.transaction(async (tx) => {
    const [done] = await tx.update(schema.signatureRequests).set({ status: "signe", signedAt, signedName: v.typedName, signedPdf: Buffer.from(sealed), signedSha256: signedSha, codeHash: null, events })
      .where(and(eq(schema.signatureRequests.id, r.id), eq(schema.signatureRequests.status, "en_attente"))).returning({ id: schema.signatureRequests.id });
    if (!done) throw new SignatureError("Ce document est déjà signé.");
    const [f] = await tx.insert(schema.employeeFiles).values({
      organizationId: r.organizationId, employeeId: r.employeeId, category: signatureFileCategory(r.kind),
      title: `${r.title} (signé le ${signedAt.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })})`, fileName: r.fileName.replace(/\.pdf$/, "-signe.pdf"),
      mime: "application/pdf", size: sealed.byteLength, data: Buffer.from(sealed), sha256: signedSha, visibleToEmployee: true, uploadedBy: r.createdBy,
    }).returning({ id: schema.employeeFiles.id });
    await tx.update(schema.signatureRequests).set({ fileId: f!.id }).where(eq(schema.signatureRequests.id, r.id));
    if (cfg) {
      const base = { firstName: e.firstName, title: r.title, signedAt, employee: `${e.firstName} ${e.lastName}`, sender: cfg.senderName };
      await enqueueMail(tx, r.organizationId, { kind: "signature_faite", to: r.signerEmail, ...signatureDoneMail({ ...base, forEmployer: false }), signatureRequestId: r.id }, cfg);
      await enqueueMail(tx, r.organizationId, { kind: "signature_faite", to: cfg.address, ...signatureDoneMail({ ...base, forEmployer: true }), signatureRequestId: r.id }, cfg);
    }
    await writeAudit(tx, { organizationId: r.organizationId, userId: "ctx" in loc ? loc.ctx.userId : e.userId, action: "signature.sign", entityType: "employee", entityId: r.employeeId, ip: meta.ip,
      after: { id: r.id, kind: r.kind, originalSha256: r.documentSha256, signedSha256: signedSha, via: "ctx" in loc ? "espace" : "lien" } });
  });
  return { organizationId: r.organizationId };
}

export async function refuseSignature(loc: Locator, note: string | null, meta: Meta, dbx: DB = defaultDb) {
  const r = await resolve(loc, dbx);
  assertOpen(r);
  const { e } = await employeeOf(r, dbx);
  const refusalNote = note?.trim().slice(0, 500) || null;
  const cfg = await activeMailConfig(r.organizationId, dbx);
  await dbx.transaction(async (tx) => {
    // Garde sur le statut : un refus concurrent d'une signature (ou d'une annulation) ne l'écrase pas.
    const [done] = await tx.update(schema.signatureRequests).set({ status: "refuse", refusalNote, codeHash: null, events: appendEvent(event("refus", meta)) })
      .where(and(eq(schema.signatureRequests.id, r.id), eq(schema.signatureRequests.status, "en_attente"))).returning({ id: schema.signatureRequests.id });
    if (!done) throw new SignatureError("Cette demande de signature n'est plus en attente.");
    if (cfg) await enqueueMail(tx, r.organizationId, { kind: "signature_refus", to: cfg.address, ...signatureRefusedMail({ employee: `${e.firstName} ${e.lastName}`, title: r.title, note: refusalNote, sender: cfg.senderName }) }, cfg);
    await writeAudit(tx, { organizationId: r.organizationId, userId: "ctx" in loc ? loc.ctx.userId : e.userId, action: "signature.refuse", entityType: "employee", entityId: r.employeeId, ip: meta.ip, after: { id: r.id } });
  });
  return { organizationId: r.organizationId };
}
