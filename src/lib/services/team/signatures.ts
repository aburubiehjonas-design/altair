/**
 * Signature électronique des documents RH (lot 4, étape 6) — signature électronique simple :
 * 1. la direction envoie un document généré (contrat, avenant, courrier) : il est figé (PDF + empreinte SHA-256) ;
 * 2. le salarié reçoit un lien personnel par e-mail (seul le SHA-256 du jeton est stocké), ou signe depuis son espace ;
 * 3. il lit le document, reçoit un code à usage unique à la même adresse, saisit le code et son nom, consent ;
 * 4. ALTAIR scelle le PDF (mention sur chaque page + certificat), le range sur sa fiche et l'envoie aux deux parties.
 * Chaque étape est horodatée dans le journal de preuve de la demande et dans l'audit.
 */
import { randomBytes } from "node:crypto";
import { eq, and, desc, inArray } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission, PermissionDeniedError } from "@/lib/auth/permissions";
import { JOB_SHEET_LABEL } from "@/lib/administratif/job-sheets";
import { type HrDocKind, HR_DOC_LABELS } from "@/lib/team/documents";
import { signatureFileCategory, managerCanReadFile, fileSensitivity } from "@/lib/team/file-rules";
import { sha256 } from "@/lib/documents/sign";
import { signatureRequestMail } from "@/lib/mail/messages";
import { lecteurReel } from "@/lib/services/core/assistance-guard";
import { writeAudit } from "@/lib/services/core/audit";
import { unSeulGeste } from "@/lib/services/core/double-geste";
import { dispatchNotification, settleNotifications } from "@/lib/services/core/notification-center";
import { hashToken } from "@/lib/services/core/auth";
import { requireEstablishment } from "@/lib/services/core/scope";
import { type DocOptions, generateHrDocument } from "@/lib/services/team/hr-documents";
import { teamMailConfig, mailLimitReached, enqueueMail } from "@/lib/services/core/mail";
import { sealFileData, openFileData } from "@/lib/team/file-crypt";
import { employeesWithAccess } from "@/lib/services/team/employee-commun";
import { seesCivilStatus } from "@/lib/services/team/team-commun";
import {
  SignatureError,
  requireMail,
  LINK_DAYS,
  appendEvent,
  event,
  refusal,
  isUuid,
  listColumns,
  loadForManager,
  employeeOf,
  currentEmail,
  remindInApp,
} from "@/lib/services/team/signatures-commun";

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

/** Une demande de signature peut-elle partir ? Boîte pleine pour l'instant : oui, il suffira d'attendre (C05-127). */
export const signatureMailReady = async (ctx: AccessContext, dbx: DB = defaultDb): Promise<boolean> =>
  !!(await teamMailConfig(ctx.organizationId, dbx)) || (await mailLimitReached(ctx.organizationId, dbx));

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
