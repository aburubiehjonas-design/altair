/**
 * Signature électronique des documents RH (lot 4, étape 6) — signature électronique simple :
 * 1. la direction envoie un document généré (contrat, avenant, courrier) : il est figé (PDF + empreinte SHA-256) ;
 * 2. le salarié reçoit un lien personnel par e-mail (seul le SHA-256 du jeton est stocké), ou signe depuis son espace ;
 * 3. il lit le document, reçoit un code à usage unique à la même adresse, saisit le code et son nom, consent ;
 * 4. ALTAIR scelle le PDF (mention sur chaque page + certificat), le range sur sa fiche et l'envoie aux deux parties.
 * Chaque étape est horodatée dans le journal de preuve de la demande et dans l'audit.
 */
import { sansAccent } from "@/lib/format/sans-accent";
import { randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { and, asc, desc, eq, gt, inArray, lt, lte, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { organisationOuverte } from "@/lib/services/core/access";
import { chacun } from "@/lib/ops/chacun";
import { assertPermission, PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { JOB_SHEET_KIND, JOB_SHEET_LABEL } from "@/lib/administratif/job-sheets";
import { HR_DOC_LABELS, type HrDocKind } from "@/lib/team/documents";
import { fileSensitivity, managerCanReadFile, signatureFileCategory } from "@/lib/team/file-rules";
import { sealSignedPdf, sha256 } from "@/lib/documents/sign";
import { DrawnSignatureError, parseDrawnSignature, pngIntact } from "@/lib/documents/drawn-signature";
import {
  CODE_MINUTES,
  signatureCodeMail,
  signatureDoneMail,
  signatureRefusedMail,
  signatureReminderMail,
  signatureRequestMail,
} from "@/lib/mail/messages";
import { assertNotAssistance, inAssistance, lecteurReel } from "@/lib/services/core/assistance-guard";
import { writeAudit } from "@/lib/services/core/audit";
import { unSeulGeste } from "@/lib/services/core/double-geste";
import { dispatchNotification, settleNotifications } from "@/lib/services/core/notification-center";
import {
  ifSomeoneTold,
  membersWith,
  mustReach,
  rangLately,
  reachedSomeone,
} from "@/lib/services/core/notification-commun";
import { authorOrTeam } from "@/lib/services/core/notification-reglages";
import { hashToken } from "@/lib/services/core/auth";
import { requireEstablishment } from "@/lib/services/core/scope";
import { generateHrDocument, type DocOptions } from "@/lib/services/team/hr-documents";
import {
  activeMailConfig,
  personalMailConfig,
  teamMailConfig,
  enqueueMail,
  mailLimitReached,
  mailQuotaLeft,
  type MailConfig,
} from "@/lib/services/core/mail";
import { openFileData, sealFileData } from "@/lib/team/file-crypt";
import { employeesWithAccess } from "@/lib/services/team/employee-commun";
import { mustChangePassword, OWN_PASSWORD_REQUIRED } from "@/lib/services/team/own-password";
import { seesCivilStatus } from "@/lib/services/team/team-commun";
import { DomainError, estRefus } from "@/lib/errors";

export class SignatureError extends DomainError {}

/** Documents que le salarié signe (l'attestation et le certificat ne portent que la signature de l'employeur). */
export const SIGNABLE_KINDS: readonly HrDocKind[] = [
  "contrat",
  "avenant",
  "avertissement",
  "fin_essai",
  "renouvellement_essai",
  "solde_tout_compte",
  "releve_heures",
];
/** Après la sortie, seuls ces papiers se signent encore : le reçu pour solde de tout compte et le dernier relevé d'heures (C02-174). */
export const signableFor = (kind: string, exited: boolean): boolean =>
  SIGNABLE_KINDS.includes(kind as HrDocKind) && (!exited || kind === "solde_tout_compte" || kind === "releve_heures");
export const SIGNATURE_STATUS_LABEL: Record<string, string> = {
  en_attente: "En attente de signature",
  signe: "Signé",
  refuse: "Refusé",
  annule: "Annulé",
};
export const LINK_DAYS = 14;
const MAX_CODES = 5,
  MAX_ATTEMPTS = 5;

type Row = typeof schema.signatureRequests.$inferSelect;
type Meta = { ip: string | null; userAgent: string | null };
/** Accès du signataire : par le lien reçu (jeton) ou depuis son espace salarié (session). */
export type Locator = { token: string } | { ctx: AccessContext; id: string };

const isUuid = (v: string) => z.string().uuid().safeParse(v).success;
const event = (name: string, meta?: Partial<Meta>) => ({
  at: new Date().toISOString(),
  event: name,
  ip: meta?.ip ?? null,
  ua: meta?.userAgent?.slice(0, 200) ?? null,
});
const maskEmail = (e: string) =>
  e.replace(/^(.)(.*)(.@.*)$/, (_m, a: string, b: string, c: string) => `${a}${"•".repeat(Math.min(b.length, 6))}${c}`);
/** Ajoute un événement au journal de preuve sans réécrire le tableau lu plus tôt (pas de perte en cas d'accès simultanés). */
const appendEvent = (ev: ReturnType<typeof event>) =>
  sql`${schema.signatureRequests.events} || ${JSON.stringify([ev])}::jsonb`;
/** Nom comparé sans accents ni ponctuation. Les autres alphabets sont gardés : sinon « 李伟 » devenait vide et tout était accepté. */
const norm = (s: string) =>
  sansAccent(s)
    .replace(/[^\p{L}]+/gu, " ")
    .trim();

const MAIL_LIMIT = "Limite d'envoi d'e-mails atteinte : réessayez plus tard, ou reliez votre propre boîte.";
async function requireMail(organizationId: string, dbx: DB): Promise<MailConfig> {
  const cfg = await teamMailConfig(organizationId, dbx);
  if (cfg) return cfg;
  // Boîte ALTAIR de secours pleine pour l'heure ou le jour : rien à activer, il suffit d'attendre.
  if (await mailLimitReached(organizationId, dbx)) throw new SignatureError(MAIL_LIMIT);
  throw new SignatureError("Activez d'abord l'envoi d'e-mails (Réglages › Connexions).");
}

/** Une demande de signature peut-elle partir ? Boîte pleine pour l'instant : oui, il suffira d'attendre (C05-127). */
export const signatureMailReady = async (ctx: AccessContext, dbx: DB = defaultDb): Promise<boolean> =>
  !!(await teamMailConfig(ctx.organizationId, dbx)) || (await mailLimitReached(ctx.organizationId, dbx));

/** Pourquoi l'e-mail n'a pas été mis en file. */
const refusal = async (organizationId: string, cfg: MailConfig, dbx: Parameters<typeof mailQuotaLeft>[2]) =>
  (await mailQuotaLeft(organizationId, cfg, dbx))
    ? "L'e-mail du salarié est mal écrit : corrigez-le sur sa fiche."
    : MAIL_LIMIT;

/** E-mail de la fiche aujourd'hui, ou null s'il a été retiré. */
const currentEmail = (email: string | null | undefined) => email?.trim().toLowerCase() || null;

async function employeeOf(r: Row, dbx: DB) {
  const [e] = await dbx.select().from(schema.employees).where(eq(schema.employees.id, r.employeeId));
  const [o] = await dbx
    .select({ name: schema.organizations.name })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, r.organizationId));
  return { e: e!, organization: o?.name ?? "" };
}

/* ── Côté direction ───────────────────────────────────────────────────── */

/** Document prêt à signer : son PDF est figé tel quel. */
export interface SignableDoc {
  bytes: Uint8Array;
  fileName: string;
  info: {
    title: string;
    companyName: string;
    representative: string;
    establishmentId: string;
    email: string | null;
    firstName: string;
  };
}

/** Génère le document, le fige et envoie le lien de signature au salarié. Une demande en attente pour le même document est annulée. */
export async function requestSignature(
  ctx: AccessContext,
  employeeId: string,
  kind: HrDocKind,
  contractId: string | null,
  options: DocOptions = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  if (!SIGNABLE_KINDS.includes(kind)) throw new SignatureError("Ce document ne se signe pas par le salarié.");
  await requireMail(ctx.organizationId, dbx);
  const doc = await generateHrDocument(ctx, employeeId, kind, contractId, dbx, options);
  return sendForSignature(ctx, employeeId, doc, { kind, label: HR_DOC_LABELS[kind], contractId }, dbx);
}

/**
 * Fige un PDF déjà préparé et envoie sa demande de signature (documents RH, fiche de poste du module Administratif). L'appelant a
 * vérifié que le salarié appartient à l'organisation et à un établissement accessible.
 */
export async function sendForSignature(
  ctx: AccessContext,
  employeeId: string,
  doc: SignableDoc,
  what: { kind: string; label: string; contractId?: string | null; jobSheet?: { id: string; version: number } },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  const { kind, label } = what;
  const contractId = what.contractId ?? null;
  const cfg = await requireMail(ctx.organizationId, dbx);
  if (!doc.info.email) throw new SignatureError("Renseignez d'abord l'e-mail du salarié sur sa fiche.");
  const email = doc.info.email.trim().toLowerCase();
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + LINK_DAYS * 86_400_000);
  const [org] = await dbx
    .select({ name: schema.organizations.name })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, ctx.organizationId));
  const id = await dbx.transaction(async (tx) => {
    // Double appui : le second envoi voit la première demande et l'annule, au lieu de laisser deux liens valables.
    await unSeulGeste(tx, `signature:${employeeId}:${kind}`);
    const prior = await tx
      .select({
        id: schema.signatureRequests.id,
        title: schema.signatureRequests.title,
      })
      .from(schema.signatureRequests)
      .where(
        and(
          eq(schema.signatureRequests.organizationId, ctx.organizationId),
          eq(schema.signatureRequests.employeeId, employeeId),
          eq(schema.signatureRequests.kind, kind),
          eq(schema.signatureRequests.status, "en_attente"),
        ),
      );
    for (const p of prior) {
      const [row] = await tx
        .select({ contractId: schema.signatureRequests.contractId })
        .from(schema.signatureRequests)
        .where(eq(schema.signatureRequests.id, p.id));
      // Relevé d'heures : seule une demande du même mois est remplacée (titre identique).
      if (
        kind === "releve_heures"
          ? p.title === doc.info.title
          : (row?.contractId ?? null) === contractId || !["contrat", "avenant", "solde_tout_compte"].includes(kind)
      ) {
        await tx
          .update(schema.signatureRequests)
          .set({ status: "annule", codeHash: null, events: appendEvent(event("annulation")) })
          .where(and(eq(schema.signatureRequests.id, p.id), eq(schema.signatureRequests.status, "en_attente")));
      }
    }
    const [r] = await tx
      .insert(schema.signatureRequests)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: doc.info.establishmentId,
        employeeId,
        kind,
        contractId,
        jobSheetId: what.jobSheet?.id ?? null,
        jobSheetVersion: what.jobSheet?.version ?? null,
        title: doc.info.title,
        fileName: doc.fileName,
        documentPdf: sealFileData(doc.bytes),
        documentSha256: sha256(doc.bytes),
        signerEmail: email,
        employerName: `${doc.info.companyName}, représentée par ${doc.info.representative}`,
        tokenHash: hashToken(token),
        expiresAt,
        events: [event("envoi")],
        createdBy: ctx.userId,
      })
      .returning({ id: schema.signatureRequests.id });
    const m = signatureRequestMail({
      firstName: doc.info.firstName,
      title: label,
      organization: doc.info.companyName || org?.name || "",
      link: `${cfg.appUrl}/signer#jeton=${token}`,
      expiresAt,
      sender: cfg.senderName,
    });
    const queued = await enqueueMail(
      tx,
      ctx.organizationId,
      { kind: "signature_demande", to: email, ...m, signatureRequestId: r!.id },
      cfg,
    );
    // Sans e-mail en file, tout s'annule : la demande n'est pas dite envoyée et le lien d'avant reste valable.
    if (!queued) throw new SignatureError(await refusal(ctx.organizationId, cfg, tx));
    // Audit RH R-19 (v0.438) : le salarié qui a Mon planning est aussi prévenu sur son téléphone (l'e-mail est déjà parti).
    const [emp] = await tx
      .select({ userId: schema.employees.userId })
      .from(schema.employees)
      .where(and(eq(schema.employees.id, employeeId), eq(schema.employees.organizationId, ctx.organizationId)));
    if (emp?.userId && (await employeesWithAccess(ctx.organizationId, [employeeId], tx)).has(employeeId))
      await dispatchNotification(tx, ctx.organizationId, [emp.userId], {
        category: "documents_rh",
        kind: "document_a_signer",
        title: `Document à signer : ${label}`,
        body: "Ouvrez Mon planning › Documents pour le lire et le signer.",
        href: "/mon-planning/documents",
        email: false,
      });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "signature.request",
      entityType: "employee",
      entityId: employeeId,
      after: { id: r!.id, kind, contractId, sha256: sha256(doc.bytes) },
    });
    return r!.id;
  });
  return { id };
}

async function loadForManager(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new SignatureError("Demande introuvable.", { code: "introuvable" });
  const [r] = await dbx
    .select()
    .from(schema.signatureRequests)
    .where(and(eq(schema.signatureRequests.id, id), eq(schema.signatureRequests.organizationId, ctx.organizationId)));
  if (!r) throw new SignatureError("Demande introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, r.establishmentId, dbx);
  return r;
}

const listColumns = {
  id: schema.signatureRequests.id,
  kind: schema.signatureRequests.kind,
  title: schema.signatureRequests.title,
  status: schema.signatureRequests.status,
  signerEmail: schema.signatureRequests.signerEmail,
  expiresAt: schema.signatureRequests.expiresAt,
  signedAt: schema.signatureRequests.signedAt,
  refusalNote: schema.signatureRequests.refusalNote,
  createdAt: schema.signatureRequests.createdAt,
  events: schema.signatureRequests.events,
  fileId: schema.signatureRequests.fileId,
};

export async function listSignatures(ctx: AccessContext, employeeId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.view");
  if (!isUuid(employeeId)) return [];
  const [e] = await dbx
    .select({ est: schema.employees.establishmentId })
    .from(schema.employees)
    .where(and(eq(schema.employees.id, employeeId), eq(schema.employees.organizationId, ctx.organizationId)));
  if (!e) return [];
  await requireEstablishment(ctx, e.est, dbx);
  const rows = await dbx
    .select(listColumns)
    .from(schema.signatureRequests)
    .where(
      and(
        eq(schema.signatureRequests.organizationId, ctx.organizationId),
        eq(schema.signatureRequests.employeeId, employeeId),
      ),
    )
    .orderBy(desc(schema.signatureRequests.createdAt))
    .limit(30);
  // Un avertissement ou une fin de période d'essai ne s'annonce pas à un compte qui n'a pas le droit de l'ouvrir (C02-125).
  const shown = rows.filter((r) => signatureFileCategory(r.kind) !== "autre" || managerCanReadFile(ctx, "autre"));
  // Adresse du signataire, connexion, appareil et motif de refus : à qui tient les dossiers, comme le registre des plannings (C13-122).
  const proof = seesCivilStatus(ctx);
  return shown.map((r) => ({
    ...r,
    signerEmail: proof ? r.signerEmail : null,
    refusalNote: proof ? r.refusalNote : null,
    events: r.events.map(({ at, event }) => ({ at, event })),
  }));
}

export async function cancelSignature(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  const r = await loadForManager(ctx, id, dbx);
  if (r.status !== "en_attente") throw new SignatureError("Seule une demande en attente peut être annulée.");
  await dbx.transaction(async (tx) => {
    // Garde sur le statut : une signature validée entre-temps n'est jamais écrasée par l'annulation.
    const [done] = await tx
      .update(schema.signatureRequests)
      .set({ status: "annule", codeHash: null, events: appendEvent(event("annulation")) })
      .where(and(eq(schema.signatureRequests.id, r.id), eq(schema.signatureRequests.status, "en_attente")))
      .returning({ id: schema.signatureRequests.id });
    if (!done) throw new SignatureError("Seule une demande en attente peut être annulée.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "signature.cancel",
      entityType: "employee",
      entityId: r.employeeId,
      after: { id: r.id },
    });
  });
}

/** Fiche de poste retirée : personne ne doit plus la signer ni être relancé pour elle. Droits vérifiés par l'appelant. */
export async function cancelSheetSignatures(ctx: AccessContext, jobSheetId: string, tx: DB): Promise<number> {
  const R = schema.signatureRequests;
  const rows = await tx
    .update(R)
    .set({ status: "annule", codeHash: null, events: appendEvent(event("annulation")) })
    .where(and(eq(R.organizationId, ctx.organizationId), eq(R.jobSheetId, jobSheetId), eq(R.status, "en_attente")))
    .returning({ id: R.id, employeeId: R.employeeId });
  for (const r of rows)
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "signature.cancel",
      entityType: "employee",
      entityId: r.employeeId,
      after: { id: r.id },
    });
  // La cloche n'annonce plus un document que le salarié ne trouverait pas.
  const users = rows.length
    ? await tx
        .select({ userId: schema.employees.userId })
        .from(schema.employees)
        .where(
          and(
            eq(schema.employees.organizationId, ctx.organizationId),
            inArray(
              schema.employees.id,
              rows.map((r) => r.employeeId),
            ),
          ),
        )
    : [];
  await settleNotifications(tx, ctx.organizationId, {
    kinds: ["document_a_signer"],
    title: `Document à signer : ${JOB_SHEET_LABEL}`,
    userIds: users.flatMap((u) => u.userId ?? []),
  });
  return rows.length;
}

/** Rappel dans la cloche et sur le téléphone du salarié, à la place de la demande précédente. */
async function remindInApp(
  tx: Parameters<Parameters<DB["transaction"]>[0]>[0],
  r: Pick<Row, "organizationId" | "employeeId" | "kind" | "title">,
  userId: string | null,
) {
  if (!userId || !(await employeesWithAccess(r.organizationId, [r.employeeId], tx)).has(r.employeeId)) return;
  // Même titre que la demande : sinon l'ancienne notification d'une fiche de poste reste à côté du rappel.
  const label = r.kind === JOB_SHEET_KIND ? JOB_SHEET_LABEL : (HR_DOC_LABELS[r.kind as HrDocKind] ?? r.title);
  const title = `Document à signer : ${label}`;
  const href = "/mon-planning/documents";
  await settleNotifications(tx, r.organizationId, { kinds: ["document_a_signer"], title, href, userIds: [userId] });
  await dispatchNotification(tx, r.organizationId, [userId], {
    category: "documents_rh",
    kind: "document_a_signer",
    title,
    body: "Rappel : il attend toujours votre signature dans Mon planning › Documents.",
    href,
    email: false,
  });
}

/** Nouveau lien (l'ancien ne fonctionne plus), valable 14 jours. */
export async function resendSignature(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  const r = await loadForManager(ctx, id, dbx);
  if (r.status !== "en_attente") throw new SignatureError("Cette demande n'est plus en attente.");
  const cfg = await requireMail(ctx.organizationId, dbx);
  const { e, organization } = await employeeOf(r, dbx);
  // Adresse corrigée sur la fiche depuis l'envoi : le contrat ne repart jamais à l'ancienne (C02-063).
  const to = currentEmail(e.email);
  if (!to) throw new SignatureError("Renseignez d'abord l'e-mail du salarié sur sa fiche.");
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + LINK_DAYS * 86_400_000);
  await dbx.transaction(async (tx) => {
    const [done] = await tx
      .update(schema.signatureRequests)
      .set({
        tokenHash: hashToken(token),
        expiresAt,
        signerEmail: to,
        codeHash: null,
        codesSent: 0,
        codeAttempts: 0,
        events: appendEvent(event("renvoi")),
      })
      // Garde sur le lien remplacé : deux renvois en même temps n'envoient qu'un e-mail, celui dont le lien marche.
      .where(
        and(
          eq(schema.signatureRequests.id, r.id),
          eq(schema.signatureRequests.status, "en_attente"),
          eq(schema.signatureRequests.tokenHash, r.tokenHash),
        ),
      )
      .returning({ id: schema.signatureRequests.id });
    if (!done) throw new SignatureError("Cette demande vient d'être modifiée : rechargez la page.");
    const m = signatureRequestMail({
      firstName: e.firstName,
      title: HR_DOC_LABELS[r.kind as HrDocKind] ?? r.title,
      organization,
      link: `${cfg.appUrl}/signer#jeton=${token}`,
      expiresAt,
      sender: cfg.senderName,
    });
    if (
      !(await enqueueMail(
        tx,
        ctx.organizationId,
        { kind: "signature_demande", to, ...m, signatureRequestId: r.id },
        cfg,
      ))
    )
      throw new SignatureError(await refusal(ctx.organizationId, cfg, tx));
    await remindInApp(tx, r, e.userId);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "signature.resend",
      entityType: "employee",
      entityId: r.employeeId,
      after: { id: r.id, ...(to !== r.signerEmail ? { emailChanged: true } : {}) },
    });
  });
}

/** Relances automatiques : 3 puis 7 jours après l'envoi (ou le dernier renvoi), entre 9 h et 20 h (heure de Paris). */
export const REMINDER_AFTER_DAYS = [3, 7] as const;

/** Échéance de la prochaine relance d'une demande en attente, ou null s'il n'y en a plus (fonction pure, testée). */
export function nextReminderAt(r: {
  createdAt: Date;
  events: { at: string; event: string }[];
  remindersSent: number;
}): Date | null {
  const days = REMINDER_AFTER_DAYS[r.remindersSent];
  if (days === undefined) return null;
  const resent = r.events.filter((e) => e.event === "renvoi").at(-1);
  const from = resent ? new Date(resent.at) : r.createdAt;
  return new Date(from.getTime() + days * 86_400_000);
}

/**
 * Planificateur : relance par e-mail les salariés qui n'ont pas encore signé (au plus 2 relances par demande).
 * Le lien est renouvelé (seul son SHA-256 est stocké, l'ancien ne fonctionne plus) sans prolonger l'échéance.
 * Organisations de démonstration exclues ; aucune relance si la boîte d'envoi n'est pas active.
 */
export async function runSignatureReminders(
  now: Date,
  parisHourNow: number,
  dbx: DB = defaultDb,
): Promise<{ sent: number }> {
  if (parisHourNow < 9 || parisHourNow >= 20) return { sent: 0 };
  const sr = schema.signatureRequests;
  const pending = await dbx
    .select({
      id: sr.id,
      organizationId: sr.organizationId,
      createdAt: sr.createdAt,
      events: sr.events,
      remindersSent: sr.remindersSent,
      lastReminderAt: sr.lastReminderAt,
      expiresAt: sr.expiresAt,
      kind: sr.kind,
      title: sr.title,
      signerEmail: sr.signerEmail,
      employeeId: sr.employeeId,
    })
    .from(sr)
    .innerJoin(schema.organizations, eq(schema.organizations.id, sr.organizationId))
    .where(
      and(
        eq(sr.status, "en_attente"),
        lt(sr.remindersSent, REMINDER_AFTER_DAYS.length),
        gt(sr.expiresAt, new Date(now.getTime() + 86_400_000)),
        // Accès arrêté : le lien déjà reçu serait remplacé par un e-mail qui ne part pas (C16-182).
        organisationOuverte(sr.organizationId),
        eq(schema.organizations.isDemo, false),
      ),
    );
  const suite = chacun("relances de signature");
  let sent = 0;
  for (const r of pending) {
    await suite.essayer(
      `document ${r.id}`,
      async () => {
        const due = nextReminderAt(r);
        if (!due || due > now) return;
        if (r.lastReminderAt && now.getTime() - r.lastReminderAt.getTime() < 2 * 86_400_000) return;
        const cfg = await teamMailConfig(r.organizationId, dbx);
        if (!cfg) return;
        const [e] = await dbx
          .select({
            firstName: schema.employees.firstName,
            email: schema.employees.email,
            userId: schema.employees.userId,
          })
          .from(schema.employees)
          .where(eq(schema.employees.id, r.employeeId));
        const to = currentEmail(e?.email);
        // Rien ne partirait : le lien déjà reçu reste valable et la relance n'est pas comptée (C02-102).
        if (!to || !z.string().email().safeParse(to).success || !(await mailQuotaLeft(r.organizationId, cfg, dbx)))
          return;
        const [o] = await dbx
          .select({ name: schema.organizations.name })
          .from(schema.organizations)
          .where(eq(schema.organizations.id, r.organizationId));
        const token = randomBytes(32).toString("base64url");
        await dbx.transaction(async (tx) => {
          // Garde sur le statut et le compteur : une signature, une annulation ou une autre passe entre-temps l'emporte.
          const [done] = await tx
            .update(sr)
            .set({
              tokenHash: hashToken(token),
              // Un code déjà parti à l'ancienne adresse ne sert plus.
              ...(to !== r.signerEmail ? { signerEmail: to, codeHash: null } : {}),
              remindersSent: r.remindersSent + 1,
              lastReminderAt: now,
              events: appendEvent(event("relance")),
            })
            .where(and(eq(sr.id, r.id), eq(sr.status, "en_attente"), eq(sr.remindersSent, r.remindersSent)))
            .returning({ id: sr.id });
          if (!done) return;
          const space = (await employeesWithAccess(r.organizationId, [r.employeeId], tx as unknown as DB)).has(
            r.employeeId,
          );
          const m = signatureReminderMail({
            firstName: e?.firstName ?? "",
            title: HR_DOC_LABELS[r.kind as HrDocKind] ?? r.title,
            organization: o?.name ?? "",
            link: `${cfg.appUrl}/signer#jeton=${token}`,
            expiresAt: r.expiresAt,
            space,
            sender: cfg.senderName,
          });
          const queued = await enqueueMail(
            tx,
            r.organizationId,
            { kind: "signature_relance", to, ...m, signatureRequestId: r.id },
            cfg,
          );
          // Refusée au dernier moment (limite atteinte entre-temps) : tout est annulé, le lien déjà reçu reste valable (C16-189).
          if (!queued) throw new Error("relance non mise en file, l'ancien lien est gardé");
          // La demande prévenait aussi le téléphone, la relance non : un salarié qui ne lit pas ses e-mails n'était pas relancé.
          await remindInApp(tx, r, e?.userId ?? null);
          await writeAudit(tx, {
            organizationId: r.organizationId,
            userId: null,
            action: "signature.remind",
            entityType: "employee",
            entityId: r.employeeId,
            after: { id: r.id, reminder: r.remindersSent + 1 },
          });
          sent++;
        });
      },
      r.organizationId,
    );
  }
  suite.conclure();
  return { sent };
}

/** Au-delà, un document périmé avant cette alerte ne sonne plus : sa fiche dit « Lien expiré ». */
const EXPIRED_WATCH_MS = 3 * 86_400_000;

/**
 * Planificateur : document jamais signé, dont le lien vient d'expirer (C16-223). Le salarié ne peut plus signer, et celui qui
 * l'avait envoyé attendait encore : une alerte par salarié et par envoi, réglée par un renvoi ou une annulation.
 */
export async function runExpiredSignatures(
  now: Date,
  parisHourNow: number,
  dbx: DB = defaultDb,
): Promise<{ told: number }> {
  if (parisHourNow < 9 || parisHourNow >= 20) return { told: 0 };
  const sr = schema.signatureRequests,
    E = schema.employees;
  const expired = and(
    eq(sr.status, "en_attente"),
    lte(sr.expiresAt, now),
    gt(sr.expiresAt, new Date(now.getTime() - EXPIRED_WATCH_MS)),
    // Déjà dit pour cet envoi ; un renvoi repousse l'échéance, et sa propre expiration sera dite à son tour.
    sql`not exists (select 1 from jsonb_array_elements(${sr.events}) x
      where x ->> 'event' = 'expiration' and (x ->> 'at')::timestamptz >= ${sr.expiresAt})`,
  );
  const people = await dbx
    .selectDistinct({ organizationId: sr.organizationId, employeeId: sr.employeeId })
    .from(sr)
    .innerJoin(schema.organizations, eq(schema.organizations.id, sr.organizationId))
    .where(and(expired, organisationOuverte(sr.organizationId), eq(schema.organizations.isDemo, false)));
  const suite = chacun("documents non signés à temps");
  let told = 0;
  for (const p of people)
    await suite.essayer(
      `salarié ${p.employeeId}`,
      async () => {
        const done = await ifSomeoneTold(dbx, async (tx) => {
          const rows = await tx
            .update(sr)
            .set({ events: appendEvent({ ...event("expiration"), at: now.toISOString() }) })
            .where(and(eq(sr.organizationId, p.organizationId), eq(sr.employeeId, p.employeeId), expired))
            .returning({ id: sr.id, by: sr.createdBy, establishmentId: sr.establishmentId });
          if (!rows.length) return false;
          const [e] = await tx
            .select({ first: E.firstName, last: E.lastName, userId: E.userId })
            .from(E)
            .where(eq(E.id, p.employeeId));
          const managers = await membersWith(
            tx,
            p.organizationId,
            "team.manage",
            rows[0]!.establishmentId,
            e?.userId ?? null,
          );
          const to = await authorOrTeam(
            tx,
            p.organizationId,
            rows.map((r) => r.by),
            managers,
            now,
          );
          const n = rows.length;
          const r = await dispatchNotification(tx, p.organizationId, to, {
            category: "documents_rh",
            kind: "signature_expiree",
            title: `${n > 1 ? `${n} documents non signés` : "Document non signé"} à temps : ${`${e?.first ?? ""} ${e?.last ?? ""}`.trim()}`,
            // Sans le nom du document : certains droits ne le voient pas.
            body: "Le lien envoyé a expiré, la signature n'est plus possible. Renvoyez le document depuis sa fiche, ou annulez la demande.",
            href: `/equipe/${p.employeeId}?onglet=documents`,
          });
          mustReach(r);
          for (const x of rows)
            await writeAudit(tx, {
              organizationId: p.organizationId,
              userId: null,
              action: "signature.expire",
              entityType: "employee",
              entityId: p.employeeId,
              after: { id: x.id },
            });
          return true;
        });
        if (done) told++;
      },
      p.organizationId,
    );
  suite.conclure();
  return { told };
}

/** Catégorie du fichier salarié qui reçoit l'exemplaire signé (et donc son niveau de sensibilité, ADR-096). */
export { signatureFileCategory };

/**
 * PDF pour la direction : le document signé s'il existe, sinon le document envoyé. Mêmes octets que le fichier salarié
 * (catégorie « contrat » pour un contrat ou un avenant, « restreint » depuis v0.611.5) : le téléchargement est inscrit dans file_downloads
 * comme par /fichiers/[id], avant de rendre les octets.
 */
export async function signaturePdfForManager(
  ctx: AccessContext,
  id: string,
  opts: { ip?: string | null } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.view");
  const r = await loadForManager(ctx, id, dbx);
  // Audit RH v0.611.5 : un contrat, un avenant ou un solde de tout compte (restreint) ne s'ouvre qu'avec team.sensitive.
  // C02-125 : un avertissement ou une fin de période d'essai (« autre »), avec le droit de gérer l'équipe.
  const category = signatureFileCategory(r.kind);
  if (!managerCanReadFile(ctx, category))
    throw new PermissionDeniedError(category === "autre" ? "team.manage" : "team.sensitive");
  const signed = r.status === "signe" && r.signedPdf;
  const bytes = openFileData(signed ? r.signedPdf! : r.documentPdf);
  const fileName = signed ? r.fileName.replace(/\.pdf$/, "-signe.pdf") : r.fileName;
  const sensitivity = fileSensitivity(category);
  if (sensitivity !== "normal") {
    await dbx.insert(schema.fileDownloads).values({
      organizationId: ctx.organizationId,
      userId: lecteurReel(ctx),
      source: "signature_request",
      entityId: r.id,
      fileName,
      sha256: signed ? r.signedSha256 : r.documentSha256,
      sensitivity,
      disposition: "inline",
      ip: opts.ip ?? null,
    });
  }
  return { bytes: new Uint8Array(bytes), fileName };
}

/* ── Côté salarié ─────────────────────────────────────────────────────── */

/** Documents à signer et signés du salarié connecté (espace salarié). */
export async function mySignatures(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "self.view");
  const rows = await dbx
    .select({ ...listColumns, userId: schema.employees.userId })
    .from(schema.signatureRequests)
    .innerJoin(schema.employees, eq(schema.employees.id, schema.signatureRequests.employeeId))
    .where(
      and(
        eq(schema.signatureRequests.organizationId, ctx.organizationId),
        eq(schema.employees.userId, ctx.userId),
        // Avant le plafond : des demandes annulées ne cachent pas un document à signer.
        inArray(schema.signatureRequests.status, ["en_attente", "signe"]),
      ),
    )
    // Ce qui reste à signer d'abord (« en_attente » avant « signe »).
    .orderBy(asc(schema.signatureRequests.status), desc(schema.signatureRequests.createdAt))
    .limit(30);
  return rows;
}

async function resolve(loc: Locator, dbx: DB): Promise<Row> {
  let r: Row | undefined;
  if ("token" in loc) {
    if (!loc.token || loc.token.length > 256) throw new SignatureError("Lien invalide.");
    [r] = await dbx
      .select()
      .from(schema.signatureRequests)
      .where(
        and(
          eq(schema.signatureRequests.tokenHash, hashToken(loc.token)),
          // Société fermée : plus rien à signer. Un document déjà signé reste lisible par la personne qui l'a signé.
          or(
            eq(schema.signatureRequests.status, "signe"),
            organisationOuverte(schema.signatureRequests.organizationId),
          ),
        ),
      )
      .limit(1);
    if (!r) throw new SignatureError("Ce lien n'est plus valable. Demandez-en un nouveau à votre responsable.");
  } else {
    assertPermission(loc.ctx, "self.view");
    if (!isUuid(loc.id)) throw new SignatureError("Document introuvable.", { code: "introuvable" });
    const [x] = await dbx
      .select({ r: schema.signatureRequests, userId: schema.employees.userId })
      .from(schema.signatureRequests)
      .innerJoin(schema.employees, eq(schema.employees.id, schema.signatureRequests.employeeId))
      .where(
        and(
          eq(schema.signatureRequests.id, loc.id),
          eq(schema.signatureRequests.organizationId, loc.ctx.organizationId),
        ),
      );
    if (!x || x.userId !== loc.ctx.userId) throw new SignatureError("Document introuvable.", { code: "introuvable" });
    r = x.r;
  }
  return r;
}

function assertOpen(r: Row) {
  if (r.status === "signe") throw new SignatureError("Ce document est déjà signé.");
  if (r.status !== "en_attente") throw new SignatureError("Cette demande de signature a été annulée ou refusée.");
  if (r.expiresAt < new Date())
    throw new SignatureError("Ce lien a expiré. Demandez-en un nouveau à votre responsable.");
}

async function addEvent(r: Row, name: string, meta: Meta, dbx: DB, once = false) {
  if (once && r.events.some((e) => e.event === name)) return;
  // Preuve de signature : ouvert ou lu par ALTAIR pendant une assistance n'est pas ouvert ou lu par le salarié (C13-134).
  if (inAssistance()) return;
  await dbx
    .update(schema.signatureRequests)
    .set({ events: appendEvent(event(name, meta)) })
    .where(eq(schema.signatureRequests.id, r.id));
}

export async function signatureView(loc: Locator, meta: Meta, dbx: DB = defaultDb) {
  let r: Row;
  try {
    r = await resolve(loc, dbx);
  } catch (e) {
    if (!estRefus(e)) throw e;
    return null;
  }
  if (r.status === "en_attente" && r.expiresAt > new Date()) await addEvent(r, "ouverture", meta, dbx, true);
  const { e, organization } = await employeeOf(r, dbx);
  return {
    title: r.title,
    kind: r.kind,
    organization,
    firstName: e.firstName,
    fullName: `${e.firstName} ${e.lastName}`,
    email: maskEmail(r.signerEmail),
    status: r.expiresAt < new Date() && r.status === "en_attente" ? "expire" : r.status,
    signedAt: r.signedAt,
    copyClosed: linkClosed(loc, r),
    expiresAt: r.expiresAt,
    codeSent: !!r.codeHash && !!r.codeExpiresAt && r.codeExpiresAt > new Date(),
  };
}

/**
 * L'exemplaire signé (salaire, adresse) s'ouvre par le lien reçu pendant 14 jours après la signature, puis seulement avec
 * son compte (C13-024) : il a été envoyé en pièce jointe, et un vieil e-mail transféré ne donne plus le contrat.
 */
const linkClosed = (loc: Locator, r: Row, now = Date.now()) =>
  "token" in loc && r.status === "signe" && now - (r.signedAt?.getTime() ?? 0) > LINK_DAYS * 86_400_000;

/** Document à lire (ou exemplaire signé). */
export async function signatureDocument(loc: Locator, meta: Meta, dbx: DB = defaultDb) {
  const r = await resolve(loc, dbx);
  if (linkClosed(loc, r))
    throw new SignatureError(
      "Ce lien a expiré. Votre exemplaire signé vous a été envoyé par e-mail ; il est aussi dans Mon espace, si vous y avez accès.",
    );
  if (r.status === "signe" && r.signedPdf)
    return { bytes: new Uint8Array(openFileData(r.signedPdf)), fileName: r.fileName.replace(/\.pdf$/, "-signe.pdf") };
  assertOpen(r);
  await addEvent(r, "lecture", meta, dbx, true);
  return { bytes: new Uint8Array(openFileData(r.documentPdf)), fileName: r.fileName };
}

/** Envoie un code à 6 chiffres à l'adresse du signataire (15 minutes, 5 codes au plus, un par minute). */
export async function sendSignatureCode(loc: Locator, meta: Meta, dbx: DB = defaultDb) {
  assertNotAssistance((m) => new SignatureError(m));
  const r = await resolve(loc, dbx);
  assertOpen(r);
  if (r.codesSent >= MAX_CODES)
    throw new SignatureError("Trop de codes demandés : demandez un nouveau lien à votre responsable.");
  if (r.codeSentAt && Date.now() - r.codeSentAt.getTime() < 60_000)
    throw new SignatureError("Un code vient d'être envoyé : patientez une minute avant d'en demander un autre.");
  const cfg = await personalMailConfig(r.organizationId, dbx);
  if (!cfg) throw new SignatureError("L'envoi d'e-mails est momentanément indisponible. Réessayez plus tard.");
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  await dbx.transaction(async (tx) => {
    const [done] = await tx
      .update(schema.signatureRequests)
      .set({
        codeHash: hashToken(`${r.id}:${code}`),
        codeExpiresAt: new Date(Date.now() + CODE_MINUTES * 60_000),
        codeSentAt: new Date(),
        codesSent: r.codesSent + 1,
        codeAttempts: 0,
        events: appendEvent(event("code_envoye", meta)),
      })
      // Garde sur le compteur : un double appui n'envoie pas deux codes dont le premier ne marcherait plus.
      .where(
        and(
          eq(schema.signatureRequests.id, r.id),
          eq(schema.signatureRequests.status, "en_attente"),
          eq(schema.signatureRequests.codesSent, r.codesSent),
        ),
      )
      .returning({ id: schema.signatureRequests.id });
    if (!done)
      throw new SignatureError("Un code vient d'être envoyé : patientez une minute avant d'en demander un autre.");
    const queued = await enqueueMail(
      tx,
      r.organizationId,
      {
        kind: "signature_code",
        to: r.signerEmail,
        security: true,
        ...signatureCodeMail({ code, title: r.title, sender: cfg.senderName }),
        signatureRequestId: r.id,
      },
      cfg,
    );
    // Sans e-mail en file, le code n'est pas dit envoyé et ne compte pas parmi les cinq (C02-102).
    if (!queued)
      throw new SignatureError(
        "Le code n'a pas pu partir. Réessayez plus tard, ou demandez à votre responsable de vérifier votre e-mail.",
      );
  });
  return { organizationId: r.organizationId, email: maskEmail(r.signerEmail) };
}

export const signInputSchema = z.object({
  code: z
    .string()
    // « 123 456 », « 123-456 » : le code recopié ou collé en deux groupes est le bon.
    .transform((v) => v.replace(/[\s\p{Pd}]/gu, ""))
    .pipe(z.string().regex(/^\d{6}$/, "Le code compte 6 chiffres.")),
  typedName: z.string().trim().min(3, "Saisissez vos nom et prénom.").max(120),
  consent: z.boolean().refine((v) => v, "Cochez la case pour confirmer votre accord."),
  /** Signature tracée à l'écran (data URL PNG), facultative. */
  drawing: z.string().max(140_000, "Signature tracée trop lourde : effacez et recommencez.").optional().nullable(),
});

/**
 * Réponse du salarié, dite dans l'application aux responsables de son restaurant : l'e-mail ne part que si le restaurant a
 * relié sa propre boîte, sinon personne n'apprenait un refus (C02-062). Le motif du refus reste sur la fiche.
 */
async function tellManagers(
  tx: Parameters<Parameters<DB["transaction"]>[0]>[0],
  r: Row,
  employee: { firstName: string; lastName: string },
  answer: "signe" | "refuse",
  signerUserId: string | null,
  /** Le restaurant a relié sa boîte : l'e-mail y part déjà. */
  boxed: boolean,
) {
  const name = `${employee.firstName} ${employee.lastName}`.trim();
  const managers = await membersWith(tx, r.organizationId, "team.manage", r.establishmentId, signerUserId);
  if (!managers.length) return false;
  const sent = await dispatchNotification(tx, r.organizationId, managers, {
    category: "documents_rh",
    kind: answer === "signe" ? "document_signe" : "document_refuse",
    title: answer === "signe" ? `Document signé par ${name}` : `Signature refusée par ${name}`,
    body: HR_DOC_LABELS[r.kind as HrDocKind] ?? r.title,
    href: `/equipe/${r.employeeId}?onglet=documents`,
    // Contrats ou avenants envoyés à toute l'équipe : une sonnerie par heure, le reste dans la cloche. Un refus sonne toujours.
    bellOnly: answer === "signe" ? await rangLately(tx, r.organizationId, managers, { kind: "document_signe" }) : [],
    ...(boxed || answer === "signe" ? { email: false as const } : { emailSansTelephone: true }),
  });
  return reachedSomeone(sent);
}

/** Vérifie le code, scelle le PDF, le range sur la fiche et envoie l'exemplaire signé aux deux parties. */
export async function signDocument(
  loc: Locator,
  input: z.input<typeof signInputSchema>,
  meta: Meta,
  dbx: DB = defaultDb,
) {
  assertNotAssistance((m) => new SignatureError(m));
  const v = signInputSchema.parse(input);
  let drawing: Uint8Array | null;
  try {
    drawing = parseDrawnSignature(v.drawing);
  } catch (e) {
    throw new SignatureError(e instanceof DrawnSignatureError ? e.message : "Signature tracée illisible.");
  }
  const r = await resolve(loc, dbx);
  assertOpen(r);
  if (!r.codeHash || !r.codeExpiresAt || r.codeExpiresAt < new Date())
    throw new SignatureError("Code expiré : demandez un nouveau code.");
  if (r.codeAttempts >= MAX_ATTEMPTS) throw new SignatureError("Trop d'essais : demandez un nouveau code.");
  // L'essai est réservé de façon atomique AVANT la comparaison : des envois simultanés ne peuvent pas dépasser MAX_ATTEMPTS
  // (garde sur le compteur, le statut et le code en cours, qu'un nouveau code remet à zéro).
  const sr = schema.signatureRequests;
  const sameCode = and(eq(sr.id, r.id), eq(sr.status, "en_attente"), eq(sr.codeHash, r.codeHash));
  const [slot] = await dbx
    .update(sr)
    .set({ codeAttempts: sql`${sr.codeAttempts} + 1` })
    .where(and(sameCode, lt(sr.codeAttempts, MAX_ATTEMPTS)))
    .returning({ attempts: sr.codeAttempts });
  if (!slot) throw new SignatureError("Trop d'essais : demandez un nouveau code.");
  const expected = Buffer.from(r.codeHash, "hex"),
    given = Buffer.from(hashToken(`${r.id}:${v.code}`), "hex");
  if (!timingSafeEqual(expected, given)) {
    await dbx
      .update(sr)
      .set({ events: appendEvent(event("code_errone", meta)) })
      .where(eq(sr.id, r.id));
    throw new SignatureError(
      slot.attempts >= MAX_ATTEMPTS ? "Code erroné. Trop d'essais : demandez un nouveau code." : "Code erroné.",
    );
  }
  const { e } = await employeeOf(r, dbx);
  const typed = norm(v.typedName),
    last = norm(e.lastName),
    first = norm(e.firstName);
  if (!typed.includes(last) || !typed.includes(first)) {
    // Bon code mais nom mal saisi : l'essai n'est pas compté comme une erreur de code.
    await dbx
      .update(sr)
      .set({ codeAttempts: sql`greatest(${sr.codeAttempts} - 1, 0)` })
      .where(sameCode);
    throw new SignatureError(
      `Saisissez vos nom et prénom tels qu'ils figurent sur le document (${e.firstName} ${e.lastName}).`,
    );
  }
  return finalizeSignature(r, loc, e, v.typedName, drawing, meta, dbx, "code");
}

/** Scelle le PDF, le range sur la fiche et envoie l'exemplaire signé aux deux parties (code vérifié, ou compte connecté + signature enregistrée). */
async function finalizeSignature(
  r: Row,
  loc: Locator,
  e: Awaited<ReturnType<typeof employeeOf>>["e"],
  typedName: string,
  drawing: Uint8Array | null,
  meta: Meta,
  dbx: DB,
  proof: "code" | "compte",
) {
  const signedAt = new Date();
  const signature = event("signature", meta);
  const events = [...r.events, signature];
  const sealed = await sealSignedPdf(new Uint8Array(openFileData(r.documentPdf)), {
    requestId: r.id,
    title: r.title,
    originalSha256: r.documentSha256,
    issuer: r.employerName,
    sentAt: r.createdAt,
    signer: { name: `${e.firstName} ${e.lastName}`, typedName, email: r.signerEmail },
    signedAt,
    ip: meta.ip,
    userAgent: meta.userAgent,
    events,
    proof,
    drawing,
  });
  const signedSha = sha256(sealed);
  const cfg = await teamMailConfig(r.organizationId, dbx);
  // Dit au salarié seulement si l'e-mail est vraiment parti : sans boîte reliée, son exemplaire est dans Mon espace.
  let emailed = false;
  await dbx.transaction(async (tx) => {
    const [done] = await tx
      .update(schema.signatureRequests)
      .set({
        status: "signe",
        signedAt,
        signedName: typedName,
        signedPdf: sealFileData(sealed),
        signedSha256: signedSha,
        codeHash: null,
        // Ajouté à la liste du moment : une lecture notée pendant le scellement du PDF n'est pas effacée (C12-056).
        events: appendEvent(signature),
        drawnSignature: drawing ? Buffer.from(drawing) : null,
      })
      .where(and(eq(schema.signatureRequests.id, r.id), eq(schema.signatureRequests.status, "en_attente")))
      .returning({ id: schema.signatureRequests.id });
    if (!done) {
      // Annulée par l'employeur pendant la signature : ne jamais laisser croire au salarié que son document est signé.
      const [reste] = await tx.select().from(schema.signatureRequests).where(eq(schema.signatureRequests.id, r.id));
      if (reste) assertOpen(reste);
      throw new SignatureError("Cette demande de signature a été annulée ou refusée.");
    }
    const [f] = await tx
      .insert(schema.employeeFiles)
      .values({
        organizationId: r.organizationId,
        employeeId: r.employeeId,
        category: signatureFileCategory(r.kind),
        title: `${r.title} (signé le ${signedAt.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })})`,
        fileName: r.fileName.replace(/\.pdf$/, "-signe.pdf"),
        mime: "application/pdf",
        size: sealed.byteLength,
        data: sealFileData(sealed),
        sha256: signedSha,
        visibleToEmployee: true,
        uploadedBy: r.createdBy,
      })
      .returning({ id: schema.employeeFiles.id });
    await tx.update(schema.signatureRequests).set({ fileId: f!.id }).where(eq(schema.signatureRequests.id, r.id));
    if (cfg) {
      const base = {
        firstName: e.firstName,
        title: r.title,
        signedAt,
        employee: `${e.firstName} ${e.lastName}`,
        space: (await employeesWithAccess(r.organizationId, [r.employeeId], tx as unknown as DB)).has(r.employeeId),
        sender: cfg.senderName,
      };
      emailed = !!(await enqueueMail(
        tx,
        r.organizationId,
        {
          kind: "signature_faite",
          to: r.signerEmail,
          ...signatureDoneMail({ ...base, forEmployer: false }),
          signatureRequestId: r.id,
        },
        cfg,
      ));
      // Copie pour l'employeur : seulement vers sa propre boîte (jamais vers la boîte ALTAIR en secours).
      if (!cfg.via)
        await enqueueMail(
          tx,
          r.organizationId,
          {
            kind: "signature_faite",
            to: cfg.address,
            ...signatureDoneMail({ ...base, forEmployer: true }),
            signatureRequestId: r.id,
          },
          cfg,
        );
    }
    await tellManagers(tx, r, e, "signe", e.userId, true);
    await writeAudit(tx, {
      organizationId: r.organizationId,
      userId: "ctx" in loc ? loc.ctx.userId : e.userId,
      action: "signature.sign",
      entityType: "employee",
      entityId: r.employeeId,
      ip: meta.ip,
      after: {
        id: r.id,
        kind: r.kind,
        originalSha256: r.documentSha256,
        signedSha256: signedSha,
        via: "ctx" in loc ? "espace" : "lien",
        drawn: !!drawing,
        proof,
      },
    });
  });
  return { organizationId: r.organizationId, emailed };
}

/**
 * v0.286 (maquette validée le 08/12) : le salarié connecté à Mon espace signe avec la signature qu'il a tracée une fois
 * (Mon planning › Ma signature). Preuve : son compte, date et heure, IP, appareil et empreinte du document ; le code par
 * e-mail reste exigé pour un document ouvert depuis le lien reçu par e-mail.
 */
export async function signWithMySignature(ctx: AccessContext, id: string, meta: Meta, dbx: DB = defaultDb) {
  assertNotAssistance((m) => new SignatureError(m));
  const loc: Locator = { ctx, id };
  const r = await resolve(loc, dbx);
  assertOpen(r);
  if (await mustChangePassword(ctx.userId, dbx)) throw new SignatureError(OWN_PASSWORD_REQUIRED);
  const [mine] = await dbx
    .select({ png: schema.employeeSignatures.png })
    .from(schema.employeeSignatures)
    .where(
      and(
        eq(schema.employeeSignatures.organizationId, ctx.organizationId),
        eq(schema.employeeSignatures.employeeId, r.employeeId),
      ),
    );
  if (!mine) throw new SignatureError("Tracez d'abord votre signature (Mon planning › Ma signature).");
  if (!pngIntact(new Uint8Array(mine.png)))
    throw new SignatureError(
      "Votre signature enregistrée est abîmée : tracez-la à nouveau (Mon planning › Ma signature).",
    );
  const { e } = await employeeOf(r, dbx);
  return finalizeSignature(r, loc, e, `${e.firstName} ${e.lastName}`, new Uint8Array(mine.png), meta, dbx, "compte");
}

export async function refuseSignature(loc: Locator, note: string | null, meta: Meta, dbx: DB = defaultDb) {
  assertNotAssistance((m) => new SignatureError(m));
  const r = await resolve(loc, dbx);
  assertOpen(r);
  const { e } = await employeeOf(r, dbx);
  const refusalNote = note?.trim().slice(0, 500) || null;
  const cfg = await activeMailConfig(r.organizationId, dbx);
  const told = await dbx.transaction(async (tx) => {
    // Garde sur le statut : un refus concurrent d'une signature (ou d'une annulation) ne l'écrase pas.
    const [done] = await tx
      .update(schema.signatureRequests)
      .set({ status: "refuse", refusalNote, codeHash: null, events: appendEvent(event("refus", meta)) })
      .where(and(eq(schema.signatureRequests.id, r.id), eq(schema.signatureRequests.status, "en_attente")))
      .returning({ id: schema.signatureRequests.id });
    if (!done) throw new SignatureError("Cette demande de signature n'est plus en attente.");
    const mailed =
      !!cfg &&
      (await enqueueMail(
        tx,
        r.organizationId,
        {
          kind: "signature_refus",
          to: cfg.address,
          ...signatureRefusedMail({
            employee: `${e.firstName} ${e.lastName}`,
            title: r.title,
            note: refusalNote,
            sender: cfg.senderName,
          }),
        },
        cfg,
      ));
    const reached = await tellManagers(tx, r, e, "refuse", e.userId, !!cfg);
    await writeAudit(tx, {
      organizationId: r.organizationId,
      userId: "ctx" in loc ? loc.ctx.userId : e.userId,
      action: "signature.refuse",
      entityType: "employee",
      entityId: r.employeeId,
      ip: meta.ip,
      after: { id: r.id },
    });
    return mailed || reached;
  });
  return { organizationId: r.organizationId, told };
}
