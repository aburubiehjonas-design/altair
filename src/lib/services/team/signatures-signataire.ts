/** Signature électronique côté signataire : lecture, code, signature et refus ; scellement du PDF. */
import { sansAccent } from "@/lib/format/sans-accent";
import { randomInt, timingSafeEqual } from "node:crypto";
import { eq, and, inArray, asc, desc, or, sql, lt } from "drizzle-orm";
import { z } from "zod";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { organisationOuverte } from "@/lib/services/core/access";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { HR_DOC_LABELS, type HrDocKind } from "@/lib/team/documents";
import { signatureFileCategory } from "@/lib/team/file-rules";
import { sealSignedPdf, sha256 } from "@/lib/documents/sign";
import { parseDrawnSignature, DrawnSignatureError, pngIntact } from "@/lib/documents/drawn-signature";
import { CODE_MINUTES, signatureCodeMail, signatureDoneMail, signatureRefusedMail } from "@/lib/mail/messages";
import { inAssistance, assertNotAssistance } from "@/lib/services/core/assistance-guard";
import { writeAudit } from "@/lib/services/core/audit";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { membersWith, rangLately, reachedSomeone } from "@/lib/services/core/notification-commun";
import { hashToken } from "@/lib/services/core/auth";
import { personalMailConfig, enqueueMail, teamMailConfig, activeMailConfig } from "@/lib/services/core/mail";
import { openFileData, sealFileData } from "@/lib/team/file-crypt";
import { employeesWithAccess } from "@/lib/services/team/employee-commun";
import { mustChangePassword, OWN_PASSWORD_REQUIRED } from "@/lib/services/team/own-password";
import { estRefus } from "@/lib/errors";
import {
  listColumns,
  type Row,
  SignatureError,
  isUuid,
  type Meta,
  appendEvent,
  event,
  employeeOf,
  LINK_DAYS,
} from "@/lib/services/team/signatures-commun";

const MAX_CODES = 5,
  MAX_ATTEMPTS = 5;
/** Accès du signataire : par le lien reçu (jeton) ou depuis son espace salarié (session). */
export type Locator = { token: string } | { ctx: AccessContext; id: string };
const maskEmail = (e: string) =>
  e.replace(/^(.)(.*)(.@.*)$/, (_m, a: string, b: string, c: string) => `${a}${"•".repeat(Math.min(b.length, 6))}${c}`);
/** Nom comparé sans accents ni ponctuation. Les autres alphabets sont gardés : sinon « 李伟 » devenait vide et tout était accepté. */
const norm = (s: string) =>
  sansAccent(s)
    .replace(/[^\p{L}]+/gu, " ")
    .trim();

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
